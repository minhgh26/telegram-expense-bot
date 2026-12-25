// @ts-expect-error: dự án không cài @types/node.
import { readFileSync, readdirSync } from 'node:fs';
// @ts-expect-error: như trên. SQLite có sẵn trong Node.
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../src/env';
import { toExcelSerial } from '../src/parse/date';

/**
 * Khoản gõ lúc OneDrive lỗi hoặc hết quyền: giữ lại, tự ghi sau, không bao giờ im lặng.
 * D1 là SQLite thật chạy đúng các file migration; OneDrive là một bảng `food_8` trong bộ nhớ.
 */
const CHAT = 111;
const NOW = Date.UTC(2026, 7, 10, 5, 0); // 12:00 ngày 10/08/2026 giờ VN
const TODAY = toExcelSerial({ y: 2026, m: 8, d: 10 });

let worker: typeof import('../src/index').default;

type Mode = 'ok' | 'down' | 'no-auth';

function setup() {
  const sqlite = new DatabaseSync(':memory:');
  for (const f of readdirSync('migrations').sort()) sqlite.exec(readFileSync(`migrations/${f}`, 'utf8'));
  const statement = (sql: string, args: unknown[]) => ({
    bind: (...a: unknown[]) => statement(sql, a),
    first: async () => sqlite.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: sqlite.prepare(sql).all(...args) }),
    run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...args).changes) } }),
  });
  const env = {
    DB: { prepare: (sql: string) => statement(sql, []) } as unknown as D1Database,
    MS_CLIENT_ID: 'CID', DRIVE_ITEM_ID: 'X', TELEGRAM_BOT_TOKEN: 'BOT',
    TELEGRAM_SECRET: 'S', ALLOWED_CHAT_ID: String(CHAT),
  } as Env;

  const state = {
    mode: 'ok' as Mode, rows: [] as unknown[][], replies: [] as string[],
    note: [] as unknown[][], deleteFails: false,
  };
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url.includes('api.telegram.org')) {
      state.replies.push(JSON.parse(init!.body as string).text);
      return json({ ok: true });
    }
    if (url.includes('login.microsoftonline.com')) {
      return state.mode === 'no-auth'
        ? json({ error: 'invalid_grant' }, 400)
        : json({ access_token: 'AT', refresh_token: 'RT', expires_in: 3600 });
    }
    if (state.mode === 'down') return json({ error: { message: '<máy chủ bận>' } }, 503);
    if (init?.method === 'DELETE') {
      if (state.deleteFails) return json({}, 503);
      state.rows.splice(Number(/index=(\d+)/.exec(url)![1]), 1);
      return new Response(null, { status: 204 });
    }
    if (url.endsWith('/rows/add')) {
      state.rows.push(JSON.parse(init!.body as string).values[0]);
      return json({ index: state.rows.length - 1 });
    }
    if (url.includes('/sort/apply')) {
      state.rows.sort((a, b) => Number(a[1] ?? Infinity) - Number(b[1] ?? Infinity) || 0);
      return json({});
    }
    if (url.includes('/dataBodyRange')) return json({ values: state.rows });
    if (url.includes('/usedRange')) return json({ address: 'S!A1:O1', values: [] });
    if (url.includes('/range(address=')) return json({ address: 'Note!A1:Z50', values: state.note });
    return json({});
  }));

  const setAuth = (ok: boolean) => {
    state.mode = ok ? 'ok' : 'no-auth';
    sqlite.exec('DELETE FROM ms_token');
    sqlite.prepare('INSERT INTO ms_token VALUES (1, ?, ?, ?)')
      .run('RT', ok ? 'AT' : null, ok ? Date.now() + 86_400_000 : 0);
  };
  setAuth(true);

  return {
    state, setAuth, sqlite,
    queue: () => sqlite.prepare('SELECT attempts FROM outbox').all() as { attempts: number }[],
    filled: () => state.rows.filter((r) => r[2] != null),
    /** Gửi một tin, trả về các tin bot trả lời. Mỗi tin cách nhau một phút. */
    say: async (text: string) => {
      vi.setSystemTime(Date.now() + 60_000);
      state.replies.length = 0;
      await worker.fetch(new Request('https://w.example/', {
        method: 'POST', headers: { 'x-telegram-bot-api-secret-token': 'S' },
        body: JSON.stringify({ message: { chat: { id: CHAT }, from: { id: CHAT }, text, date: 0 } }),
      }), env);
      return state.replies.join('\n---\n');
    },
    cron: async () => {
      vi.setSystemTime(Date.now() + 300_000);
      state.replies.length = 0;
      await worker.scheduled({} as ScheduledController, env);
      return state.replies.join('\n---\n');
    },
    openReauthLink: async () => {
      const { state: s } = sqlite.prepare('SELECT state FROM pending_auth').get() as { state: string };
      state.replies.length = 0;
      await worker.fetch(new Request(`https://w.example/oauth/callback?code=C&state=${s}`), env);
      return state.replies.join('\n---\n');
    },
  };
}

beforeEach(async () => {
  // Bảng mã viết tắt được nhớ ở phạm vi module: nạp lại để test này không thấy bản của test kia.
  vi.resetModules();
  worker = (await import('../src/index')).default;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('hết quyền OneDrive', () => {
  it('giữ khoản, /reauth xong thì cron tự ghi đúng một dòng', async () => {
    const bot = setup();
    bot.setAuth(false);

    const held = await bot.say('/food phở 50k hsbc');
    expect(held).toContain('🔑');
    expect(held).toContain('phở · 50.000đ · 10/08 → Ăn uống sinh hoạt');
    expect(held).toContain('/reauth');

    // Chờ bao lâu cũng không mất lượt thử nào.
    for (let i = 0; i < 25; i++) expect(await bot.cron()).toBe('');
    expect(bot.queue()).toEqual([{ attempts: 0 }]);

    await bot.say('/reauth');
    bot.state.mode = 'ok';
    expect(await bot.openReauthLink()).toContain('Có 1 khoản đang chờ');
    expect(bot.filled()).toHaveLength(0);

    expect(await bot.cron()).toContain('✅ phở');
    await bot.cron();
    expect(bot.filled()).toEqual([['[hsbc] phở', TODAY, 50_000]]);
    expect(bot.queue()).toHaveLength(0);
  });

  it('không có khoản chờ → /reauth không nhắc tới khoản nào', async () => {
    const bot = setup();
    await bot.say('/reauth');
    expect(await bot.openReauthLink()).not.toContain('đang chờ');
  });

  it.each(['/today', '/thang', '/undo'])('%s báo hết quyền và chỉ sang /reauth', async (command) => {
    const bot = setup();
    await bot.say('/food phở 50k');
    bot.setAuth(false);
    const reply = await bot.say(command);
    expect(reply).toContain('🔑');
    expect(reply).toContain('/reauth');
  });
});

describe('OneDrive lỗi', () => {
  it.each(['/today', '/thang', '/undo'])('%s báo lỗi, không im lặng', async (command) => {
    const bot = setup();
    await bot.say('/food phở 50k');
    bot.state.mode = 'down';
    expect(await bot.say(command)).toContain('⚠️ OneDrive đang lỗi');
  });

  it('thử 20 lần không được → tin ❌ nói rõ khoản nào, lỗi được thoát HTML, rồi thôi', async () => {
    const bot = setup();
    bot.state.mode = 'down';
    expect(await bot.say('/food bún <bò> 50k 9/8')).toContain('⏳');

    for (let i = 0; i < 19; i++) expect(await bot.cron()).toBe('');
    const last = await bot.cron();
    expect(last).toContain('❌');
    expect(last).toContain('bún &lt;bò&gt; · 50.000đ · 09/08 → Ăn uống sinh hoạt');
    expect(last).toContain('&lt;máy chủ bận&gt;');
    expect(await bot.cron()).toBe('');
  });

  it('mỗi lượt cron ghi tối đa 4 khoản, lượt sau ghi tiếp', async () => {
    const bot = setup();
    bot.state.mode = 'down';
    for (let i = 1; i <= 7; i++) await bot.say(`/food món${i} 50k`);
    bot.state.mode = 'ok';
    await bot.cron();
    expect(bot.filled()).toHaveLength(4);
    await bot.cron();
    expect(bot.filled()).toHaveLength(7);
  });

  it('gõ mã viết tắt lúc chưa đọc được bảng mã → mã được bung khi ghi', async () => {
    const bot = setup();
    bot.state.note = [Object.assign(Array(26).fill(''), { 4: 'CF', 5: 'cà phê' })];
    bot.state.mode = 'down';
    await bot.say('/food cf sáng 30k');
    bot.state.mode = 'ok';
    await bot.cron();
    expect(bot.filled()).toEqual([['cà phê sáng', TODAY, 30_000]]);
  });
});

describe('/undo', () => {
  it('khoản mới nhất còn chờ ghi → bỏ khoản đó, không đụng khoản trước trong Excel', async () => {
    const bot = setup();
    await bot.say('/food phở 50k');
    bot.state.mode = 'down';
    await bot.say('/food bún 30k');
    bot.state.mode = 'ok';

    expect(await bot.say('/undo')).toContain('Đã bỏ khoản đang chờ ghi: bún · 30.000đ');
    await bot.cron();
    expect(bot.filled()).toEqual([['phở', TODAY, 50_000]]);

    expect(await bot.say('/undo')).toContain('Đã hoàn tác: phở');
    expect(bot.filled()).toHaveLength(0);
  });

  it.each(['đọc bảng', 'xoá dòng'])('lỗi lúc %s → gõ lại /undo vẫn hoàn tác được', async (step) => {
    const bot = setup();
    await bot.say('/food phở 50k');
    if (step === 'đọc bảng') bot.state.mode = 'down'; else bot.state.deleteFails = true;
    expect(await bot.say('/undo')).toContain('chưa hoàn tác được: phở');

    bot.state.mode = 'ok';
    bot.state.deleteFails = false;
    expect(await bot.say('/undo')).toContain('Đã hoàn tác: phở');
    expect(bot.filled()).toHaveLength(0);
  });
});
