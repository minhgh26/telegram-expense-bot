// @ts-expect-error: dự án không cài @types/node.
import { readFileSync, readdirSync } from 'node:fs';
// @ts-expect-error: như trên. SQLite có sẵn trong Node.
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../src/env';
import { toExcelSerial } from '../src/parse/date';
import { d1Of } from './d1';

/**
 * Lưu vào D1 rồi báo ngay, chuyển sang Excel sau (docs/adr/0005). Excel giả nhớ trạng thái từng bảng và
 * dựng sheet tháng từ đó, nên kiểm được cả dòng trong file lẫn con số người dùng đọc.
 */
const CHAT = 111;
const NOW = Date.UTC(2026, 7, 10, 5, 0);
const TODAY = toExcelSerial({ y: 2026, m: 8, d: 10 });
const HEAD = ['Mô tả', 'Ngày', 'số tiền'];

let worker: typeof import('../src/index').default;

function setup() {
  const sqlite = new DatabaseSync(':memory:');
  for (const f of readdirSync('migrations').sort()) {
    // Trên cloud không chạy được migration 0011 tới 0013: bot phải tự tạo các bảng và chỉ mục này.
    if (!/^001[123]/.test(f)) sqlite.exec(readFileSync(`migrations/${f}`, 'utf8'));
  }
  sqlite.prepare('INSERT INTO ms_token VALUES (1, ?, ?, ?)').run('R', 'AT', NOW + 365 * 86_400_000);
  const env = {
    DB: d1Of(sqlite), MS_CLIENT_ID: 'CID', DRIVE_ITEM_ID: 'X',
    TELEGRAM_BOT_TOKEN: 'BOT', TELEGRAM_SECRET: 'S', ALLOWED_CHAT_ID: String(CHAT),
  } as Env;

  const tables: Record<string, unknown[][]> = {};
  const rowsOf = (t: string) => (tables[t] ??= []);
  const state = {
    down: false,
    /** Lệnh thêm dòng: `lost` = lỗi và không thêm; `ambiguous` = ĐÃ thêm nhưng vẫn báo lỗi. */
    add: 'ok' as 'ok' | 'lost' | 'ambiguous',
    session: 'ok' as 'ok' | 'refused' | 'dies',
  };
  const order: string[] = [];
  const graph: { method: string; path: string; session: string | null }[] = [];
  const shown = new Map<number, { text: string; buttons: any[] }>();
  let messageId = 100;
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });
  const sum = (t: string) => rowsOf(t).reduce((n, r) => n + (Number(r[2]) || 0), 0);

  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(init.body as string) : {};
    const method = init?.method ?? 'GET';
    if (url.includes('api.telegram.org')) {
      const call = url.split('/').pop()!;
      order.push(call);
      const id = body.message_id ?? (call === 'sendMessage' ? ++messageId : 0);
      const old = shown.get(id);
      if (call !== 'answerCallbackQuery' && body.chat_id) {
        shown.set(id, { text: body.text ?? old?.text ?? '', buttons: body.reply_markup?.inline_keyboard?.flat() ?? [] });
      }
      return json({ ok: true, result: { message_id: id } });
    }
    const path = decodeURIComponent(url.split('/workbook/')[1]!);
    const session = (init?.headers as Record<string, string>)['workbook-session-id'] ?? null;
    order.push(path);
    graph.push({ method, path, session });
    if (state.down) return json({ error: 'bận' }, 503);
    if (path === 'createSession') return state.session === 'refused' ? json({}, 400) : json({ id: 'PHIEN' }, 201);
    if (state.session === 'dies' && session && path !== 'closeSession') {
      return json({ error: { code: 'invalidSessionReCreatable' } }, 404);
    }
    if (path === 'closeSession') return new Response(null, { status: 204 });
    if (path.includes('/usedRange')) {
      const left = [['Ăn uống sinh hoạt', '', ''], HEAD, ...rowsOf('food_8'), ['Linh tinh', '', ''], HEAD, ...rowsOf('other_8')];
      const right: [string, number][] = [
        ['Ăn uống sinh hoạt', sum('food_8')], ['Linh tinh', sum('other_8')],
        ['Tổng chi', sum('food_8') + sum('other_8')], ['Thu nhập', sum('income_8')],
      ];
      return json({
        address: 'Tháng 8!A1:O9',
        values: Array.from({ length: Math.max(left.length, right.length) }, (_, i) => [
          ...(left[i] ?? ['', '', '']), ...Array(9).fill(''), ...(right[i] ?? ['', '']), '',
        ]),
      });
    }
    if (path.includes('/range(address=')) return json({ address: 'Note!A1:Z50', values: [] });
    const rows = rowsOf(/^tables\/([^/]+)/.exec(path)![1]!);
    const at = Number(/index=(\d+)/.exec(path)?.[1]);
    if (path.endsWith('/rows/add')) {
      if (state.add !== 'lost' || body.values[0][2] === null) rows.push(body.values[0].map((v: unknown) => v ?? ''));
      return state.add === 'ok' ? json({ index: rows.length - 1 }) : json({ error: 'hết giờ' }, 504);
    }
    if (path.endsWith('/sort/apply')) {
      rows.sort((a, b) => (Number(a[1]) || Infinity) - (Number(b[1]) || Infinity) || 0);
      return json({});
    }
    if (path.includes('/dataBodyRange')) return json({ values: rows });
    if (method === 'DELETE') { rows.splice(at, 1); return new Response(null, { status: 204 }); }
    if (body.values) rows[at] = rows[at]!.map((old, i) => body.values[0][i] ?? old);
    return json({});
  }));

  const post = async (update: unknown, ctx?: ExecutionContext) => {
    vi.setSystemTime(Date.now() + 1000);
    await worker.fetch(new Request('https://w.example/', {
      method: 'POST', headers: { 'x-telegram-bot-api-secret-token': 'S' }, body: JSON.stringify(update),
    }), env, ctx);
  };
  const say = (text: string, ctx?: ExecutionContext) =>
    post({ message: { chat: { id: CHAT }, from: { id: CHAT }, text, date: 0 } }, ctx);
  const press = async (label: string, id = Math.max(...[...shown].filter(([, m]) => m.buttons.length).map(([k]) => k))) => {
    const b = shown.get(id)!.buttons.find((x) => x.text.includes(label));
    await post({ callback_query: { id: 'CB', from: { id: CHAT }, data: b.callback_data, message: { chat: { id: CHAT }, message_id: id } } });
  };
  /** Đăng nhập trang web, trả về hàm gọi API. */
  const web = async () => {
    const at = 'https://w.example';
    const call = (path: string, cookie: string, body?: unknown) => worker.fetch(new Request(`${at}/web/api/${path}`, {
      headers: { cookie, ...(body ? { 'content-type': 'application/json', origin: at } : {}) },
      ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
    }), env);
    await say('/web');
    const code = /<code>([0-9A-Z-]+)<\/code>/.exec([...shown.values()].at(-1)!.text)![1]!;
    const cookie = (await call('login', '', { code })).headers.get('set-cookie')!.split(';')[0]!;
    return {
      history: async (more = '') => await (await call(`history${more}`, cookie)).json() as any,
      back: async (id: unknown, step: unknown) => {
        const r = await call('history-back', cookie, { id, step });
        return { status: r.status, body: await r.json() as any };
      },
      anonymous: async (body?: unknown) => (await call(body ? 'history-back' : 'history', '', body)).status,
    };
  };
  return {
    env, sqlite, state, order, graph, shown, tables, say, press, web,
    cron: async () => {
      vi.setSystemTime(Date.now() + 300_000);
      await worker.scheduled({ scheduledTime: Date.now() } as ScheduledController, env);
    },
    minute: async () => {
      vi.setSystemTime(Date.now() + 60_000);
      await worker.scheduled({ cron: '* * * * *', scheduledTime: Date.now() } as ScheduledController, env);
    },
    last: () => shown.get(messageId)!.text,
    filled: (t = 'food_8') => rowsOf(t).filter((r) => r[0] !== ''),
    waiting: () => sqlite.prepare('SELECT * FROM outbox').all().length as number,
    events: () => sqlite.prepare('SELECT action FROM entry_event ORDER BY id').all().map((r: any) => r.action) as string[],
    ids: () => new Set(sqlite.prepare('SELECT entry_id FROM entry_event').all().map((r: any) => r.entry_id)),
  };
}

beforeEach(async () => {
  vi.resetModules();
  worker = (await import('../src/index')).default;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('báo ngay, ghi Excel sau', () => {
  it('trả lời Telegram khi chưa có lệnh OneDrive nào; tin 📝 sau đó đổi thành tin ✅ có tổng', async () => {
    const t = setup();
    const jobs: Promise<unknown>[] = [];
    let atReply: string[] = [];
    await t.say('/food phở 50k', {
      waitUntil: (p: Promise<unknown>) => { atReply = [...t.order]; jobs.push(p); },
    } as unknown as ExecutionContext);
    expect(atReply).toEqual(['sendMessage']);
    expect(t.last()).toContain('📝 Đã lưu: phở · 50.000đ');

    await Promise.all(jobs);
    expect(t.filled()).toEqual([['phở', TODAY, 50_000]]);
    expect(t.shown.size).toBe(1);
    expect(t.last()).toMatch(/✅ phở[\s\S]*Tổng chi T8\s+50\.000đ/);
    expect(t.waiting()).toBe(0);
    expect(t.events()).toEqual(['received', 'writing', 'written']);
    expect(t.ids().size).toBe(1);
  });

  it('nhiều khoản gõ lúc OneDrive lỗi → vào Excel đúng thứ tự gõ', async () => {
    const t = setup();
    t.state.down = true;
    for (const d of ['một', 'hai', 'ba']) await t.say(`/food ${d} 50k`);
    t.state.down = false;
    await t.cron();
    expect(t.filled().map((r) => r[0])).toEqual(['một', 'hai', 'ba']);
  });
});

describe('lịch chạy mỗi phút', () => {
  /** Lượt chạy nền bị Cloudflare cắt trước khi kịp ghi. */
  const cut = { waitUntil: () => {} } as unknown as ExecutionContext;
  const typed = async (n: number) => {
    const t = setup();
    const lock = () => t.sqlite.exec("INSERT OR REPLACE INTO excel_lock VALUES (1, 'lượt trước', 9e15)");
    await t.say('/undo');
    lock();
    for (let i = 1; i <= n; i++) await t.say(`/food món${i} 50k`, cut);
    t.sqlite.exec('DELETE FROM excel_lock');
    return t;
  };

  it('6 khoản còn chờ → hai lượt là vào hết, đúng thứ tự', async () => {
    const t = await typed(6);
    expect(t.filled()).toHaveLength(0);
    await t.minute();
    expect(t.filled()).toHaveLength(4);
    await t.minute();
    expect(t.filled().map((r) => r[0])).toEqual([1, 2, 3, 4, 5, 6].map((i) => `món${i}`));
  });

  it('OneDrive hỏng → lượt mỗi phút không đốt lần thử, và không nhắc thẻ hay đăng ký menu', async () => {
    const t = await typed(1);
    t.state.down = true;
    for (let i = 0; i < 5; i++) await t.minute();
    expect(t.sqlite.prepare('SELECT attempts FROM outbox').get()).toMatchObject({ attempts: 1 });
    expect(t.order).not.toContain('setMyCommands');
    t.state.down = false;
    await t.cron();
    expect(t.filled()).toHaveLength(1);
  });
});

describe('không ghi trùng, không mất khoản', () => {
  it('OneDrive báo lỗi dù dòng đã vào Excel → lần thử lại không thêm dòng nữa', async () => {
    const t = setup();
    t.state.add = 'ambiguous';
    await t.say('/food phở 50k');
    expect(t.waiting()).toBe(1);
    t.state.add = 'ok';
    await t.cron();
    expect(t.filled()).toHaveLength(1);
    expect(t.waiting()).toBe(0);
    expect(t.last()).toMatch(/✅ phở[\s\S]*Tổng chi T8\s+50\.000đ/);
    await t.say('/undo');
    expect(t.filled()).toHaveLength(0);
  });

  it('có sẵn một khoản giống hệt → khoản thứ hai hỏng vẫn được ghi, đủ hai dòng', async () => {
    const t = setup();
    await t.say('/food gửi xe 5k');
    t.state.add = 'lost';
    await t.say('/food gửi xe 5k');
    t.state.add = 'ok';
    await t.cron();
    expect(t.filled()).toHaveLength(2);
  });

  it('khoản hỏng đang chờ, gõ thêm khoản giống hệt ghi được → khoản chờ vẫn được ghi', async () => {
    const t = setup();
    t.state.add = 'lost';
    await t.say('/food gửi xe 5k');
    t.state.add = 'ok';
    await t.say('/food gửi xe 5k');
    expect(t.filled()).toHaveLength(1);
    await t.cron();
    expect(t.filled()).toHaveLength(2);
  });

  it('bị cắt sau khi dòng đã vào Excel → lượt sau chỉ báo tin và dọn bảng', async () => {
    const t = setup();
    await t.say('/food phở 50k');
    const e = {
      category: 'food', description: 'phở', date: { y: 2026, m: 8, d: 10 }, source: null, amount: 50_000,
      entryId: 'w-cat', before: 0,
    };
    t.sqlite.prepare('INSERT INTO outbox (chat_id, payload_json, created_at) VALUES (?, ?, ?)')
      .run(CHAT, JSON.stringify(e), Date.now());
    await t.cron();
    expect(t.filled()).toHaveLength(1);
    expect(t.waiting()).toBe(0);
  });

  it('lượt khác đang giữ khoá → chưa ghi; khoá hết hạn thì cron ghi', async () => {
    const t = setup();
    t.state.down = true;
    await t.say('/food phở 50k');
    t.state.down = false;
    t.sqlite.prepare('INSERT INTO excel_lock VALUES (1, ?, ?)').run('khác', Date.now() + 10_000_000);
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((f: () => void) => { queueMicrotask(f); return 0; }) as any);
    await t.cron();
    expect(t.filled()).toHaveLength(0);
    await t.press('Hoàn tác');
    expect(t.waiting()).toBe(1);
    t.sqlite.exec('UPDATE excel_lock SET expires = 0');
    await t.cron();
    expect(t.filled()).toHaveLength(1);
  });
});

describe('khoản chưa vào Excel', () => {
  const held = async () => {
    const t = setup();
    t.state.down = true;
    await t.say('/food phở 50k');
    return t;
  };

  it('Hoàn tác: bỏ hẳn, không bao giờ vào Excel', async () => {
    const t = await held();
    await t.press('Hoàn tác');
    expect(t.last()).toContain('↩️ Đã hoàn tác: phở');
    t.state.down = false;
    await t.cron();
    expect(t.filled()).toHaveLength(0);
    expect(t.events()).toEqual(['received', 'failed', 'undone']);
  });

  it('Sửa tiền rồi Đổi nhóm: vào Excel đúng số mới, nhóm mới', async () => {
    const t = await held();
    await t.press('Sửa tiền', 101);
    await t.say('45k');
    await t.press('Đổi nhóm', 101);
    await t.press('Linh tinh', 101);
    expect(t.shown.get(101)!.text).toContain('phở · 45.000đ · 10/08 → Linh tinh');
    t.state.down = false;
    await t.cron();
    expect(t.filled()).toHaveLength(0);
    expect(t.filled('other_8')).toEqual([['phở', TODAY, 45_000]]);
    expect(t.events()).toEqual(['received', 'failed', 'amount', 'category', 'writing', 'written']);
  });

  it('chưa rõ đã vào Excel chưa mà bấm Hoàn tác → ghi cho xong rồi xoá đúng dòng đó', async () => {
    const t = setup();
    t.state.add = 'ambiguous';
    await t.say('/food phở 50k');
    t.state.add = 'ok';
    await t.press('Hoàn tác');
    expect(t.filled()).toHaveLength(0);
    expect(t.waiting()).toBe(0);
  });

  it('/today và /thang tính cả khoản đang chờ, đúng nhóm; ghi xong không bị cộng hai lần', async () => {
    const t = setup();
    await t.say('/food cơm 30k');
    await t.say('/other pin 20k');
    t.state.add = 'lost';
    await t.say('/food phở 50k');
    const read = async () => {
      await t.say('/today');
      const today = t.last();
      await t.say('/thang');
      return [today, t.last()] as const;
    };
    const [today, month] = await read();
    expect(today).toContain('phở');
    expect(today).toContain('Tổng: 100.000đ');
    expect(month).toMatch(/Ăn uống sinh hoạt\s+80\.000đ/);
    expect(month).toMatch(/Linh tinh\s+20\.000đ/);
    t.state.add = 'ok';
    await t.cron();
    const [todayAfter, monthAfter] = await read();
    expect(todayAfter).toContain('Tổng: 100.000đ');
    expect(monthAfter).toBe(month);
  });

  it('/undo sau khi khoản cũ được ghi trễ vẫn trỏ khoản gõ sau cùng', async () => {
    const t = setup();
    t.state.add = 'lost';
    await t.say('/food cũ 10k');
    t.state.add = 'ok';
    await t.say('/food mới 20k');
    await t.cron();
    expect(t.filled()).toHaveLength(2);
    await t.say('/undo');
    expect(t.filled().map((r) => r[0])).toEqual(['cũ']);
  });
});

describe('phiên Excel', () => {
  it('mọi lệnh của một lượt ghi dùng chung một phiên, xong thì đóng', async () => {
    const t = setup();
    await t.say('/food phở 50k');
    const paths = t.graph.map((g) => g.path);
    expect(paths.filter((p) => p === 'createSession')).toHaveLength(1);
    expect(paths.at(-1)).toBe('closeSession');
    expect(t.graph.slice(1).every((g) => g.session === 'PHIEN')).toBe(true);
  });

  it.each(['refused', 'dies'] as const)('phiên %s → vẫn ghi được, đúng một dòng', async (mode) => {
    const t = setup();
    t.state.session = mode;
    await t.say('/food phở 50k');
    expect(t.filled()).toHaveLength(1);
    expect(t.waiting()).toBe(0);
  });
});

describe('lịch sử từng khoản trên trang web', () => {
  const brief = (e: any) => e.steps.map((s: any) => [s.action, s.after?.amount ?? null, s.back ?? false]);

  it('sửa tiền rồi đổi nhóm → thấy đủ các bước; quay lại bản đầu thì Excel về đúng dòng ban đầu', async () => {
    const t = setup();
    await t.say('/food phở hsbc 50k');
    await t.press('Sửa tiền');
    await t.say('70k');
    await t.press('Đổi nhóm', 101);
    await t.press('Linh tinh', 101);
    expect(t.filled('other_8')).toEqual([['[hsbc] phở', TODAY, 70_000]]);

    const w = await t.web();
    const [e] = (await w.history()).entries;
    expect(e).toMatchObject({ status: 'excel', now: { description: 'phở', source: 'hsbc', amount: 70_000, category: 'other' } });
    expect(e).not.toHaveProperty('chatId');
    expect(brief(e)).toEqual([
      ['category', 70_000, false], ['amount', 70_000, true], ['written', null, false], ['received', 50_000, true],
    ]);

    const r = await w.back(e.id, e.steps.at(-1).id);
    expect(r).toEqual({ status: 200, body: { text: 'Đã quay lại bản này.' } });
    expect(t.filled('food_8')).toEqual([['[hsbc] phở', TODAY, 50_000]]);
    expect(t.filled('other_8')).toEqual([]);
    expect(t.shown.get(101)!.text).toMatch(/✅ phở[\s\S]*50\.000đ[\s\S]*Tổng chi T8\s+50\.000đ/);
    expect([...t.shown.values()].at(-1)!.text).toBe('⏪ phở quay lại bản trước: 70.000đ → 50.000đ, Linh tinh → Ăn uống sinh hoạt');
    const [now] = (await w.history()).entries;
    expect(now.now).toMatchObject({ amount: 50_000, category: 'food' });
    expect(brief(now)[0]).toEqual(['reverted', 50_000, false]);
    // Nút dưới tin ✅ và /undo vẫn trỏ đúng khoản.
    await t.say('/undo');
    expect(t.filled('food_8')).toEqual([]);
  });

  it('chỉ khác số tiền → sửa tại chỗ, không thêm hay xoá dòng', async () => {
    const t = setup();
    await t.say('/food phở 50k');
    await t.press('Sửa tiền');
    await t.say('70k');
    const w = await t.web();
    const [e] = (await w.history()).entries;
    t.graph.length = 0;
    await w.back(e.id, e.steps.at(-1).id);
    expect(t.filled()).toEqual([['phở', TODAY, 50_000]]);
    expect(t.graph.some((g) => g.method === 'DELETE' || g.path.endsWith('/rows/add'))).toBe(false);
  });

  it('khoản đã hoàn tác → lấy lại được bản bất kỳ; bấm hai lần vẫn một dòng; lịch sử nối tiếp', async () => {
    const t = setup();
    await t.say('/food phở 50k');
    await t.press('Sửa tiền');
    await t.say('70k');
    await t.press('Hoàn tác', 101);
    expect(t.filled()).toEqual([]);
    const w = await t.web();
    const [e] = (await w.history()).entries;
    expect(e.status).toBe('undone');
    expect(brief(e)).toEqual([
      ['undone', null, false], ['amount', 70_000, true], ['written', null, false], ['received', 50_000, true],
    ]);
    const step = e.steps.at(-1).id;
    const rs = await Promise.all([w.back(e.id, step), w.back(e.id, step)]);
    // Lượt sau thấy khoản đã được lấy lại rồi, hoặc bị chặn vì trùng mã: đằng nào cũng một dòng.
    expect(rs.some((r) => r.status === 200)).toBe(true);
    expect(t.filled()).toEqual([['phở', TODAY, 50_000]]);
    expect(t.waiting()).toBe(0);
    const { entries } = await w.history();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ status: 'excel', now: { amount: 50_000 } });
    // Hoàn tác lần nữa rồi lấy lại lần nữa vẫn được.
    await t.press('Hoàn tác');
    const again = (await w.history()).entries[0];
    await w.back(again.id, again.steps.find((s: any) => s.back).id);
    expect(t.filled()).toHaveLength(1);
  });

  it('khoản còn chờ → sửa trong hàng đợi, vào Excel đúng bản đã chọn', async () => {
    const t = setup();
    t.state.down = true;
    await t.say('/food phở 50k');
    await t.press('Sửa tiền');
    await t.say('70k');
    const w = await t.web();
    const [e] = (await w.history()).entries;
    expect(e.status).toBe('waiting');
    expect((await w.back(e.id, e.steps.at(-1).id)).status).toBe(200);
    t.state.down = false;
    await t.cron();
    expect(t.filled()).toEqual([['phở', TODAY, 50_000]]);
  });

  it('dòng đã bị sửa tay trong Excel → không đụng vào file, trang báo rõ', async () => {
    const t = setup();
    await t.say('/food phở 50k');
    await t.press('Sửa tiền');
    await t.say('70k');
    t.tables.food_8![0]![2] = 71_000;
    const w = await t.web();
    const [e] = (await w.history()).entries;
    const r = await w.back(e.id, e.steps.at(-1).id);
    expect(r).toEqual({ status: 409, body: { error: 'Không tìm thấy dòng trong Excel.' } });
    expect(t.filled()).toEqual([['phở', TODAY, 71_000]]);
  });

  it('OneDrive báo lỗi dù dòng mới đã vào → trang bảo mở Excel xem, không chỉ nói chưa sửa được', async () => {
    const t = setup();
    await t.say('/food phở 50k');
    await t.press('Đổi nhóm');
    await t.press('Linh tinh', 101);
    const w = await t.web();
    const [e] = (await w.history()).entries;
    t.state.add = 'ambiguous';
    const r = await w.back(e.id, e.steps.at(-1).id);
    expect(r.status).toBe(409);
    expect(r.body.error).toContain('mở Excel xem khoản này đã đổi chưa');
  });

  it('chưa đăng nhập, id bịa, bước không quay lại được → từ chối, Excel và nhật ký không đổi', async () => {
    const t = setup();
    await t.say('/food phở 50k');
    const w = await t.web();
    const [e] = (await w.history()).entries;
    const written = e.steps[0].id;
    expect(await w.anonymous()).toBe(401);
    expect(await w.anonymous({ id: e.id, step: e.steps[1].id })).toBe(401);
    const before = t.events().length;
    for (const [id, step] of [["w-' OR 1=1", 1], [e.id, '1'], [e.id, 1.5], [null, 1]]) {
      expect((await w.back(id, step)).status).toBe(400);
    }
    for (const [id, step] of [[e.id, written], [e.id, 9999], ['w-00000000', e.steps[1].id]]) {
      expect((await w.back(id, step)).status).toBe(409);
    }
    for (const q of ['?before=1%20OR%201', '?id=x', '?id=w-00000000']) expect((await w.history(q)).error).toBeTruthy();
    expect(await w.history(`?id=${e.id}`)).toEqual(e);
    expect(t.events()).toHaveLength(before);
    expect(t.filled()).toEqual([['phở', TODAY, 50_000]]);
  });

  it('lỗi OneDrive hiện số lần, không lộ chi tiết; loại thao tác lạ bị bỏ qua', async () => {
    const t = setup();
    t.state.down = true;
    await t.say('/food phở 50k');
    await t.cron();
    t.sqlite.exec("INSERT INTO entry_event (entry_id, chat_id, action, detail, created_at) SELECT entry_id, 111, 'loai_moi', '{}', 1 FROM entry_event LIMIT 1");
    const w = await t.web();
    const page = await w.history();
    expect(page.entries[0].steps.map((s: any) => [s.action, s.times])).toEqual([['failed', 2], ['received', undefined]]);
    expect(JSON.stringify(page)).not.toContain('bận');
  });

  it('nhiều khoản → chia trang, không sót không lặp', async () => {
    const t = setup();
    t.state.down = true;
    for (let i = 0; i < 11; i++) await t.say(`/food món${i} 50k`);
    const w = await t.web();
    const first = await w.history();
    const second = await w.history(`?before=${first.next}`);
    expect(first.entries).toHaveLength(8);
    expect(second.next).toBeNull();
    expect([...first.entries, ...second.entries].map((e: any) => e.now.description))
      .toEqual(Array.from({ length: 11 }, (_, i) => `món${10 - i}`));
  });
});
