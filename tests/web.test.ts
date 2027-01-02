// @ts-expect-error: dự án không cài @types/node.
import { readFileSync, readdirSync } from 'node:fs';
// @ts-expect-error: như trên. SQLite có sẵn trong Node.
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1Of } from './d1';
import type { Env } from '../src/env';
import worker from '../src/index';
import { enqueue } from '../src/queue';
import { CLIENT_JS } from '../src/web/client';
import { readEntry } from '../src/web/entry';
import { HTML, MANIFEST, STYLE_CSS } from '../src/web/page';
import { failureReason } from '../src/ai/ask';
import { readAmount } from '../src/web/photo';
import { rawSignature } from '../src/web/lock';
import { SHELL_HTML, SW_JS } from '../src/web/shell';

const CHAT = 111;
const OTHER = 222;
const NOW = Date.UTC(2026, 7, 10, 5, 0); // 12:00 ngày 10/08/2026 giờ VN
const ORIGIN = 'https://bot.example.workers.dev';
const DAY = 86_400_000;

/**
 * `migrated: false` = D1 trên cloud chưa chạy migration 0006 và 0016, bot phải tự tạo bảng.
 * `lock: false` = người dùng đã tắt khoá vân tay, để các test khác tua thời gian thoải mái.
 */
function setup({ migrated = true, lock = false } = {}) {
  const sqlite = new DatabaseSync(':memory:');
  for (const f of readdirSync('migrations').sort()) {
    if (!migrated && /^00(06|16)/.test(f)) continue;
    sqlite.exec(readFileSync(`migrations/${f}`, 'utf8'));
  }
  if (!lock) {
    sqlite.exec('CREATE TABLE IF NOT EXISTS web_lock_rule (chat_id INTEGER PRIMARY KEY, minutes INTEGER NOT NULL)');
    sqlite.exec(`INSERT INTO web_lock_rule VALUES (${CHAT}, -1), (${OTHER}, -1)`);
  }
  sqlite.prepare('INSERT INTO ms_token VALUES (1, ?, ?, ?)').run('RT', 'AT', NOW + 365 * DAY);
  const env = {
    DB: d1Of(sqlite),
    MS_CLIENT_ID: 'CID', DRIVE_ITEM_ID: 'FILE-ID-BI-MAT', TELEGRAM_BOT_TOKEN: 'BOT',
    TELEGRAM_SECRET: 'S', ALLOWED_CHAT_ID: `${CHAT},${OTHER}`,
  } as Env;

  const state = {
    rows: [] as unknown[][], replies: [] as { chat: number; text: string; markup: string }[],
    graphDown: false, telegramDown: false,
  };
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url.includes('api.telegram.org')) {
      if (state.telegramDown) return json({ ok: false }, 500);
      const b = JSON.parse(init!.body as string);
      if (b.text) state.replies.push({ chat: b.chat_id, text: b.text, markup: JSON.stringify(b.reply_markup ?? '') });
      return json({ ok: true, result: { message_id: 1 } });
    }
    if (state.graphDown) return json({ error: { message: `lỗi ở ${url}` } }, 503);
    if (url.endsWith('/rows/add')) {
      state.rows.push(JSON.parse(init!.body as string).values[0]);
      return json({ index: state.rows.length - 1 });
    }
    if (url.includes('/dataBodyRange')) return json({ values: state.rows });
    if (url.includes('/usedRange')) {
      return json({ address: 'S!A1:O3', values: [
        ['Ăn uống sinh hoạt', '', '', '', '', '', '', '', '', '', '', '', 'Ăn uống sinh hoạt', 90000, ''],
        ['Mô tả', 'Ngày', 'số tiền', '', '', '', '', '', '', '', '', '', 'Tổng chi', 90000, ''],
        ['cơm', 46244, 90000, '', '', '', '', '', '', '', '', '', 'Thu nhập', 5000000, ''],
      ] });
    }
    if (url.includes('/range(address=')) return json({ address: 'Note!A1:Z50', values: [] });
    return json({});
  }));

  const telegram = (text: string, from = CHAT, chat = from) => worker.fetch(new Request(`${ORIGIN}/`, {
    method: 'POST', headers: { 'x-telegram-bot-api-secret-token': 'S' },
    body: JSON.stringify({ message: { chat: { id: chat }, from: { id: from }, text, date: 0 } }),
  }), env);
  const press = (data: string) => worker.fetch(new Request(`${ORIGIN}/`, {
    method: 'POST', headers: { 'x-telegram-bot-api-secret-token': 'S' },
    body: JSON.stringify({ callback_query: { id: '1', from: { id: CHAT }, data, message: { chat: { id: CHAT } } } }),
  }), env);

  const call = (path: string, o: { cookie?: string; body?: unknown; headers?: Record<string, string>; method?: string } = {}) =>
    worker.fetch(new Request(`${ORIGIN}${path}`, {
      method: o.method ?? (o.body === undefined ? 'GET' : 'POST'),
      headers: {
        ...(o.body === undefined ? {} : { 'content-type': 'application/json', origin: ORIGIN }),
        ...(o.cookie ? { cookie: o.cookie } : {}), ...o.headers,
      },
      ...(o.body === undefined ? {} : { body: JSON.stringify(o.body) }),
    }), env);

  const newCode = async (from = CHAT) => {
    await telegram('/web', from);
    return /<code>([0-9A-Z-]+)<\/code>/.exec(state.replies.at(-1)!.text)![1]!;
  };
  const cookieOf = (r: Response) => r.headers.get('set-cookie')!.split(';')[0]!;
  const signIn = async (from = CHAT) => cookieOf(await call('/web/api/login', { body: { code: await newCode(from) } }));
  return { env, sqlite, state, telegram, press, call, newCode, signIn, cookieOf };
}

const entry = (over: Record<string, unknown> = {}) => ({
  id: crypto.randomUUID(), amount: '40k', description: 'ăn trưa', category: 'food',
  source: null, date: '2026-08-10', ...over,
});

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('chưa đăng nhập', () => {
  it.each(['month', 'due', 'frequent'])('GET %s → 401, không chạm OneDrive', async (p) => {
    const { call } = setup();
    const r = await call(`/web/api/${p}`);
    expect(r.status).toBe(401);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('ghi khoản → 401, không có dòng nào', async () => {
    const { call, state } = setup();
    expect((await call('/web/api/entry', { body: entry() })).status).toBe(401);
    expect(state.rows).toEqual([]);
  });

  it('cookie bịa, rỗng, hoặc chính là mã băm trong D1 → 401', async () => {
    const { call, signIn, sqlite } = setup();
    await signIn();
    const hash = (sqlite.prepare('SELECT token_hash FROM web_session').get() as { token_hash: string }).token_hash;
    for (const v of ['', 'x', 'A'.repeat(43), hash, "' OR 1=1 --"]) {
      expect((await call('/web/api/month', { cookie: `__Host-phien=${v}` })).status).toBe(401);
    }
  });

  it('khung trang không chứa số liệu hay id file, có đủ header bảo vệ', async () => {
    const { call } = setup();
    for (const p of ['/web', '/web/app.js', '/web/sw.js', '/web/style.css', '/web/manifest.webmanifest', '/web/icon-192.png', '/web/api/month', '/web/khong-co']) {
      const r = await call(p);
      expect(r.headers.get('content-security-policy')).toContain("default-src 'none'");
      expect(r.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
      expect(r.headers.get('content-security-policy')).not.toContain('unsafe');
      expect(r.headers.get('cache-control')).toBe('no-store');
      expect(r.headers.get('x-content-type-options')).toBe('nosniff');
      expect(r.headers.get('strict-transport-security')).toBeTruthy();
      expect(await r.text()).not.toContain('FILE-ID-BI-MAT');
    }
  });

  it('http thường → chuyển sang https, không nhận POST', async () => {
    const { env } = setup();
    const http = (init?: RequestInit) => worker.fetch(new Request('http://bot.example.workers.dev/web/api/login', init), env);
    expect((await http()).headers.get('location')).toBe(`${ORIGIN}/web`);
    expect((await http({ method: 'POST', body: '{}' })).status).toBe(400);
  });
});

describe('mã đăng nhập', () => {
  it('đăng nhập được, kể cả D1 chưa chạy migration; cookie khoá chặt; có tin báo kèm nút đăng xuất', async () => {
    const { call, newCode, state, sqlite, cookieOf } = setup({ migrated: false });
    const code = await newCode();
    expect(state.replies.at(-1)!.markup).toContain(`${ORIGIN}/web#ma-${code}`);
    const r = await call('/web/api/login', { body: { code: code.toLowerCase() } });
    expect(r.status).toBe(200);
    const cookie = r.headers.get('set-cookie')!;
    for (const flag of ['__Host-', 'Secure', 'HttpOnly', 'SameSite=Strict', 'Path=/']) expect(cookie).toContain(flag);
    expect(cookie).not.toContain('Domain');
    expect(state.replies.at(-1)).toMatchObject({ chat: CHAT, markup: expect.stringContaining('web:out') });
    expect((await call('/web/api/month', { cookie: cookieOf(r) })).status).toBe(200);
    // D1 không giữ bản gốc của mã hay cookie.
    const dump = JSON.stringify([sqlite.prepare('SELECT * FROM web_session').all(), sqlite.prepare('SELECT * FROM web_code').all()]);
    expect(dump).not.toContain(cookieOf(r).split('=')[1]);
    expect(dump).not.toContain(code.replaceAll('-', ''));
  });

  it('dùng một lần, kể cả hai lượt gửi cùng lúc', async () => {
    const { call, newCode } = setup();
    const code = await newCode();
    const rs = await Promise.all([1, 2, 3].map(() => call('/web/api/login', { body: { code } })));
    expect(rs.map((r) => r.status).sort()).toEqual([200, 401, 401]);
  });

  it('hết hạn sau 5 phút; mã mới làm mã cũ mất hiệu lực', async () => {
    const { call, newCode } = setup();
    const old = await newCode();
    const code = await newCode();
    expect((await call('/web/api/login', { body: { code: old } })).status).toBe(401);
    vi.setSystemTime(NOW + 5 * 60_000 + 1);
    expect((await call('/web/api/login', { body: { code } })).status).toBe(401);
  });

  it('mã sai định dạng → 401, không hỏi D1', async () => {
    const { call, env } = setup();
    const spy = vi.spyOn(env.DB, 'prepare');
    for (const code of ['', 'ABC', 'A'.repeat(500), 123, null, { a: 1 }]) {
      expect((await call('/web/api/login', { body: { code } })).status).toBe(401);
    }
    expect(spy).not.toHaveBeenCalled();
  });

  it('không báo được qua Telegram → không mở phiên', async () => {
    const { call, newCode, state, sqlite } = setup();
    const code = await newCode();
    state.telegramDown = true;
    const r = await call('/web/api/login', { body: { code } });
    expect(r.status).toBe(503);
    expect(r.headers.get('set-cookie')).toBeNull();
    expect(sqlite.prepare('SELECT * FROM web_session').all()).toEqual([]);
  });

  it('gõ /web trong nhóm, hoặc người lạ gõ → không có mã nào được gửi', async () => {
    const { telegram, state, sqlite } = setup();
    await telegram('/web', CHAT, -100);
    expect(state.replies.at(-1)!.text).toContain('chat riêng');
    await telegram('/web', 999);
    expect(state.replies).toHaveLength(1);
    expect(sqlite.prepare('SELECT * FROM web_code').all()).toEqual([]);
  });

  it('đăng xuất tất cả ngay khi tin báo vừa tới → phiên đó chết', async () => {
    const { call, newCode, press, cookieOf } = setup();
    const code = await newCode();
    const real = globalThis.fetch;
    let pressed = false;
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const r = await real(url, init);
      if (!pressed && String(init?.body).includes('vừa đăng nhập')) { pressed = true; await press('web:out'); }
      return r;
    });
    const cookie = cookieOf(await call('/web/api/login', { body: { code } }));
    expect(pressed).toBe(true);
    expect((await call('/web/api/frequent', { cookie })).status).toBe(401);
  });

  it('/reauth trong nhóm bị từ chối: bot in token OneDrive vào chat đã gõ lệnh', async () => {
    const { telegram, state, sqlite } = setup();
    await telegram('/reauth', CHAT, -100);
    expect(state.replies.at(-1)!.text).toContain('chat riêng');
    expect(sqlite.prepare('SELECT * FROM pending_auth').all()).toEqual([]);
    await telegram('/reauth');
    expect(sqlite.prepare('SELECT * FROM pending_auth').all()).toHaveLength(1);
  });

  it('User-Agent chứa HTML không lọt vào tin báo', async () => {
    const { call, newCode, state } = setup();
    await call('/web/api/login', { body: { code: await newCode() }, headers: { 'user-agent': '<a href="x">Android</a>' } });
    expect(state.replies.at(-1)!.text).not.toContain('<a');
  });
});

describe('phiên', () => {
  it('chết sau 7 ngày không dùng', async () => {
    const { call, signIn } = setup();
    const cookie = await signIn();
    vi.setSystemTime(NOW + 6 * DAY);
    expect((await call('/web/api/frequent', { cookie })).status).toBe(200);
    vi.setSystemTime(NOW + 12 * DAY);
    expect((await call('/web/api/frequent', { cookie })).status).toBe(200);
    vi.setSystemTime(NOW + 19 * DAY + 1);
    expect((await call('/web/api/frequent', { cookie })).status).toBe(401);
  });

  it('chết sau 30 ngày dù dùng hằng ngày', async () => {
    const { call, signIn } = setup();
    const cookie = await signIn();
    for (let d = 1; d < 30; d++) {
      vi.setSystemTime(NOW + d * DAY);
      expect((await call('/web/api/frequent', { cookie })).status).toBe(200);
    }
    vi.setSystemTime(NOW + 30 * DAY);
    expect((await call('/web/api/frequent', { cookie })).status).toBe(401);
  });

  it('đăng xuất thì cookie cũ không dùng lại được', async () => {
    const { call, signIn } = setup();
    const cookie = await signIn();
    expect((await call('/web/api/logout', { cookie, body: {} })).headers.get('set-cookie')).toContain('Max-Age=0');
    expect((await call('/web/api/frequent', { cookie })).status).toBe(401);
  });

  it.each(['nút', '/web thoat all', '/web thoat'])('%s: mọi thiết bị của mọi tài khoản bị đăng xuất, mã đang chờ bị huỷ', async (how) => {
    const { call, signIn, newCode, press, telegram } = setup();
    const cookies = [await signIn(), await signIn(OTHER)];
    const code = await newCode();
    await (how === 'nút' ? press('web:out') : telegram(how));
    for (const cookie of cookies) expect((await call('/web/api/frequent', { cookie })).status).toBe(401);
    expect((await call('/web/api/login', { body: { code } })).status).toBe(401);
  });

  it('/web ls: thiết bị, vị trí ở lần dùng gần nhất, phiên đã hết không hiện', async () => {
    const { env, sqlite, telegram, call, signIn, state } = setup({ migrated: false });
    await telegram('/web ls');
    expect(state.replies.at(-1)!.text).toBe('Không có thiết bị nào đang đăng nhập trang web.');
    await signIn(OTHER);
    vi.setSystemTime(NOW + 6 * DAY);
    const cookie = await signIn();
    vi.setSystemTime(NOW + 6 * DAY + 60_000);
    const from = (city: string) => {
      const r = new Request(`${ORIGIN}/web/api/frequent`, {
        headers: { cookie, 'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/140 Safari/537' },
      });
      Object.defineProperty(r, 'cf', { value: { city, country: 'VN' } });
      return worker.fetch(r, env);
    };
    await from('Hanoi');
    await from('<b>Hue');
    await telegram('/web ls');
    const { text, markup } = state.replies.at(-1)!;
    expect(text).toContain('2 thiết bị');
    expect(text).toContain('<b>1.</b> Windows, Chrome · &lt;b&gt;Hue, VN\nĐăng nhập 12:00 16/08 · vừa dùng');
    expect(text).toContain('Đăng nhập 12:00 10/08 · dùng lần cuối 12:00 10/08');
    expect(text).not.toContain('Hanoi');
    expect(markup).toContain('web:out');

    // Phiên mở từ bản trước, chưa có dòng thiết bị.
    sqlite.exec('DELETE FROM web_device');
    vi.setSystemTime(NOW + 8 * DAY);
    await telegram('/web ls');
    expect(state.replies.at(-1)!.text).toContain('1 thiết bị');
    expect(state.replies.at(-1)!.text).toContain('Chưa rõ thiết bị');
    expect((await call('/web/api/frequent', { cookie })).status).toBe(200);
  });

  it('ghi chép cho /web ls không bắt người dùng chờ, nhưng vẫn được ghi', async () => {
    const { signIn, sqlite, env } = setup();
    const cookie = await signIn();
    sqlite.exec('UPDATE web_session SET last_seen = last_seen - 3600000');
    const seen = () => (sqlite.prepare('SELECT last_seen FROM web_session').get() as { last_seen: number }).last_seen;
    const before = seen();
    const later: Promise<unknown>[] = [];
    const ctx = { waitUntil: (p: Promise<unknown>) => { later.push(p); } } as unknown as ExecutionContext;
    const r = await worker.fetch(new Request(`${ORIGIN}/web/api/lock`, { headers: { cookie } }), env, ctx);
    expect(r.status).toBe(200);
    expect(later.length).toBeGreaterThan(0);
    await Promise.all(later);
    expect(seen()).toBeGreaterThan(before);
  });

  it('/web ls trong nhóm → từ chối, không lộ vị trí', async () => {
    const { telegram, signIn, state } = setup();
    await signIn();
    await telegram('/web ls', CHAT, OTHER);
    expect(state.replies.at(-1)!.text).toContain('chat riêng');
  });

  it('gõ sai sau /web → chỉ dẫn, không gửi mã, không đăng xuất ai', async () => {
    const { call, signIn, telegram, state, sqlite } = setup();
    const cookie = await signIn();
    await telegram('/web thoat al');
    expect(state.replies.at(-1)!.text).toContain('/web thoat all');
    expect(sqlite.prepare('SELECT * FROM web_code').all()).toEqual([]);
    expect((await call('/web/api/frequent', { cookie })).status).toBe(200);
  });

  it('tài khoản bị gỡ khỏi danh sách được phép → phiên hết hiệu lực ngay', async () => {
    const { call, signIn, env } = setup();
    const cookie = await signIn(OTHER);
    env.ALLOWED_CHAT_ID = String(CHAT);
    expect((await call('/web/api/frequent', { cookie })).status).toBe(401);
  });
});

describe('trang khác mượn cookie', () => {
  it.each([
    ['origin trang khác', { origin: 'https://evil.example' }],
    ['origin null', { origin: 'null' }],
    ['worker khác cùng tài khoản', { origin: 'https://khac.example.workers.dev' }],
    ['sec-fetch-site cross-site', { 'sec-fetch-site': 'cross-site' }],
    ['sec-fetch-site same-site', { 'sec-fetch-site': 'same-site' }],
  ])('%s → 403, không ghi', async (_, headers) => {
    const { call, signIn, state } = setup();
    const cookie = await signIn();
    expect((await call('/web/api/entry', { cookie, body: entry(), headers })).status).toBe(403);
    expect(state.rows).toEqual([]);
  });

  it('form HTML thường (không phải JSON) hoặc body quá lớn → 400', async () => {
    const { call, signIn, state } = setup();
    const cookie = await signIn();
    expect((await call('/web/api/entry', { cookie, body: entry(), headers: { 'content-type': 'text/plain' } })).status).toBe(400);
    expect((await call('/web/api/entry', { cookie, body: entry({ description: 'a'.repeat(5000) }) })).status).toBe(400);
    expect(state.rows).toEqual([]);
  });
});

describe('ghi khoản từ trang web', () => {
  it('ra đúng dòng như tin nhắn Telegram, và tin ✅ về Telegram', async () => {
    const { call, signIn, state } = setup();
    const cookie = await signIn();
    const r = await call('/web/api/entry', { cookie, body: entry({ amount: '40', source: 'hsbc' }) });
    expect(await r.json()).toEqual({ status: 'saved' });
    expect(state.rows[0]).toEqual(['[hsbc] ăn trưa', 46244, 40000]);
    expect(state.replies.some((m) => m.chat === CHAT && m.text.includes('✅'))).toBe(true);
  });

  it('gửi lại cùng một lần bấm Lưu → một dòng', async () => {
    const { call, signIn, state } = setup();
    const cookie = await signIn();
    const body = entry();
    await call('/web/api/entry', { cookie, body });
    expect(await (await call('/web/api/entry', { cookie, body })).json()).toEqual({ status: 'duplicate' });
    expect(state.rows.filter((x) => x[0])).toHaveLength(1);
  });

  it('3000 → hỏi lại, chưa ghi; bấm một trong hai số thì ghi đúng số đó', async () => {
    const { call, signIn, state } = setup();
    const cookie = await signIn();
    const r = await call('/web/api/entry', { cookie, body: entry({ amount: '3000' }) });
    expect(await r.json()).toEqual({ choices: [3000, 3000000] });
    expect(state.rows).toEqual([]);
    await call('/web/api/entry', { cookie, body: entry({ amount: 3000 }) });
    expect(state.rows[0]![2]).toBe(3000);
    // Nút hay ghi 500đ không được thành 500.000đ.
    await call('/web/api/entry', { cookie, body: entry({ amount: 500 }) });
    expect(state.rows.some((r) => r[2] === 500)).toBe(true);
  });

  it('OneDrive lỗi → vào hàng đợi, không lộ chi tiết lỗi', async () => {
    const { call, signIn, state, sqlite } = setup();
    const cookie = await signIn();
    state.graphDown = true;
    expect(await (await call('/web/api/entry', { cookie, body: entry() })).json()).toEqual({ status: 'saved' });
    expect(sqlite.prepare('SELECT * FROM outbox').all()).toHaveLength(1);
    expect(await (await call('/web/api/month', { cookie })).text()).not.toContain('FILE-ID-BI-MAT');
  });

  it('trả lời trình duyệt khi chưa có lệnh OneDrive nào; flush ghi nốt khoản còn chờ', async () => {
    const { call, signIn, state, env, sqlite } = setup();
    const cookie = await signIn();
    const fetched = vi.mocked(fetch);
    fetched.mockClear();
    const r = await worker.fetch(new Request(`${ORIGIN}/web/api/entry`, {
      method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN, cookie }, body: JSON.stringify(entry()),
    }), env, { waitUntil: () => {} } as unknown as ExecutionContext);
    expect(await r.json()).toEqual({ status: 'saved' });
    expect(fetched.mock.calls.some(([u]) => String(u).includes('graph.microsoft'))).toBe(false);

    // Lượt chạy nền có thể chưa xong hoặc đã bị cắt: gọi flush vẫn chỉ ra một dòng.
    expect(await (await call('/web/api/flush', { cookie, body: {} })).json()).toEqual({ left: 0 });
    expect(state.rows.filter((x) => x[0])).toHaveLength(1);
    expect(sqlite.prepare('SELECT * FROM outbox').all()).toHaveLength(0);
  });

  it('mã viết tắt bung ra thành công thức → ghi nguyên mã, không ghi công thức', async () => {
    const { call, signIn, state } = setup();
    const cookie = await signIn();
    const fetched = globalThis.fetch;
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => (url.includes('/range(address=')
      ? new Response(JSON.stringify({ address: 'Note!A1:Z50', values: [['', '', '', '', 'ZZ', '=1+1']] }))
      : fetched(url, init)));
    vi.setSystemTime(Date.now() + DAY / 2);
    await call('/web/api/entry', { cookie, body: entry({ description: 'zz' }) });
    expect(state.rows[0]![0]).toBe('zz');
  });

  it('không ghi được, không giữ được, Telegram cũng hỏng → báo lỗi, bấm Lưu lại vẫn ghi được', async () => {
    const { call, signIn, state, env } = setup();
    const cookie = await signIn();
    const body = entry();
    const prepare = env.DB.prepare;
    const fetchOk = globalThis.fetch;
    env.DB.prepare = (sql: string) => {
      if (sql.includes('INTO outbox')) throw new Error('D1 lỗi');
      return prepare(sql);
    };
    vi.stubGlobal('fetch', async () => { throw new Error('mạng'); });
    expect((await call('/web/api/entry', { cookie, body })).status).toBe(503);
    env.DB.prepare = prepare;
    vi.stubGlobal('fetch', fetchOk);
    expect(await (await call('/web/api/entry', { cookie, body })).json()).toEqual({ status: 'saved' });
    expect(state.rows.filter((x) => x[0])).toHaveLength(1);
  });

  it.each([
    ['công thức', { description: '=HYPERLINK("http://x")' }], ['công thức sau ký tự ẩn', { description: '\u200b=1+1' }],
    ['@', { description: '@SUM(A1)' }], ['dấu cộng', { description: '+1' }],
    ['mô tả trống', { description: '  ' }], ['mô tả dài', { description: 'a'.repeat(121) }],
    ['nhóm lạ', { category: '__proto__' }], ['nhóm lạ 2', { category: 'food/../x' }], ['nguồn lạ', { source: 'constructor' }],
    ['thu nhập trả bằng thẻ', { category: 'income', source: 'hsbc' }],
    ['31/2', { date: '2026-02-31' }], ['năm chưa có file', { date: '2030-01-01' }], ['ngày sai kiểu', { date: 5 }],
    ['số âm', { amount: '-40k' }], ['số khổng lồ', { amount: '9'.repeat(20) }], ['số lẻ', { amount: 40.5 }], ['số 0', { amount: 0 }], ['số âm 2', { amount: -5 }], ['số quá lớn', { amount: 1e300 }], ['tiền sai kiểu', { amount: [40] }],
    ['id lạ', { id: 'x' }],
  ])('%s → từ chối, không có dòng nào', async (_, over) => {
    const { call, signIn, state } = setup();
    const cookie = await signIn();
    const r = await call('/web/api/entry', { cookie, body: entry(over) });
    expect(r.status).toBe(422);
    expect(state.rows).toEqual([]);
  });
});

describe('ghi bằng tin nhắn ở trang web', () => {
  /** OneDrive giả cũng nhận lượt đổi định dạng ngày như một dòng trống tên. */
  const written = (state: { rows: unknown[][] }) => state.rows.filter((x) => x[0]);
  const say = (text: string, over: Record<string, unknown> = {}) => ({ id: crypto.randomUUID(), text, at: NOW, ...over });

  it.each([
    '/food ăn trưa 40k', '/eat_out cà phê 45k hsbc hqua', '/force tiền nhà 5tr 1/8', '/transport grab 32 hôm qua zlp', '/FOOD cơm 2 người 80k',
  ])('%s → ra đúng dòng như gõ trong Telegram', async (text) => {
    const a = setup();
    await a.telegram(text);
    const b = setup();
    const r = await b.call('/web/api/entry', { cookie: await b.signIn(), body: say(text) });
    expect(r.status).toBe(200);
    expect(written(b.state)).toHaveLength(1);
    expect(written(b.state)).toEqual(written(a.state));
  });

  it('trả về khoản đã đọc được để hiện dưới tin; gửi lại cùng id thì không thêm dòng', async () => {
    const { call, signIn, state } = setup();
    const cookie = await signIn();
    const body = say('/eat_out cà phê 45k hsbc hqua');
    const read = { category: 'eat_out', description: 'cà phê', amount: 45000, source: 'hsbc', date: { y: 2026, m: 8, d: 9 } };
    expect(await (await call('/web/api/entry', { cookie, body })).json()).toMatchObject({ status: 'saved', entry: read });
    expect(await (await call('/web/api/entry', { cookie, body })).json()).toMatchObject({ status: 'duplicate', entry: read });
    expect(written(state)).toHaveLength(1);
  });

  it('3000 → hỏi lại; chỉ nhận một trong hai số đã hỏi', async () => {
    const { call, signIn, state } = setup();
    const cookie = await signIn();
    const body = say('/food gửi xe 3000');
    for (const over of [{}, { amount: 999 }]) {
      const r = await call('/web/api/entry', { cookie, body: { ...body, ...over } });
      expect([r.status, await r.json()]).toEqual([422, { choices: [3000, 3_000_000] }]);
    }
    expect(state.rows).toEqual([]);
    await call('/web/api/entry', { cookie, body: { ...body, amount: 3000 } });
    expect(written(state).map((r) => r[2])).toEqual([3000]);
  });

  it('tin sai → 422 kèm lời chỉ dẫn, không ghi gì', async () => {
    const { call, signIn, state } = setup();
    const cookie = await signIn();
    for (const [text, error] of [
      ['ăn trưa 40k', 'bắt đầu bằng tên nhóm'], ['/thang 8', 'chỉ ghi khoản'], ['/food ăn trưa', 'số tiền'], ['/food 40k', 'mô tả'],
      ['/food =1+1 40k', 'không được bắt đầu'], ['/income lương 20tr hsbc', 'hsbc'], ['/food a 40k 1/1/2019', '2019'],
      [`/food ${'a'.repeat(300)} 40k`, 'dài quá'], ['', 'bắt đầu bằng tên nhóm'],
    ]) {
      const r = await call('/web/api/entry', { cookie, body: say(text!) });
      expect(r.status).toBe(422);
      expect((await r.json() as { error: string }).error).toContain(error);
    }
    expect(state.rows).toEqual([]);
  });

  it('gõ lúc mất mạng, hôm sau mới gửi được → vẫn là ngày gõ; giờ máy bịa thì theo giờ máy chủ', () => {
    const { env } = setup();
    const day = (at: unknown) => {
      const r = readEntry(env, say('/food phở 50k', { at }), { shortcodes: {} });
      return 'entry' in r && r.entry.date.d;
    };
    expect(day(NOW - DAY)).toBe(9);
    for (const at of [NOW + 40 * DAY, NOW - 40 * DAY, 'x', undefined]) expect(day(at)).toBe(10);
  });

  describe('mở lại trang vẫn thấy tin cũ', () => {
    type Said = { said: { id: string; at: number; text: string; status: string; now: { amount: number } }[]; next: number | null };
    const recall = async (b: ReturnType<typeof setup>, cookie: string, q = '') =>
      (await b.call(`/web/api/said${q}`, { cookie })).json() as Promise<Said>;

    it('hôm sau, ở máy khác: đủ tin đã ghi, đúng chữ đã gõ, cũ trước; tin sai và khoản ghi kiểu khác thì không có', async () => {
      const b = setup();
      const cookie = await b.signIn();
      b.state.graphDown = true; // Đồng hồ đứng yên nên không chờ nổi OneDrive giữa các khoản; tin có từ lúc nhận.
      const first = say('/food  ăn trưa 40k');
      await b.call('/web/api/entry', { cookie, body: first });
      await b.call('/web/api/entry', { cookie, body: first });
      await b.call('/web/api/entry', { cookie, body: say('ăn tối') });
      await b.call('/web/api/entry', { cookie, body: entry() });
      await b.telegram('/food phở 50k');
      await b.call('/web/api/entry', { cookie, body: say('/eat_out cà phê 45k hsbc hqua') });
      vi.setSystemTime(NOW + DAY);
      const r = await recall(b, await b.signIn());
      expect(r.next).toBeNull();
      expect(r.said).toMatchObject([
        { id: first.id, at: NOW, text: '/food ăn trưa 40k', now: { category: 'food', description: 'ăn trưa', amount: 40000 } },
        { text: '/eat_out cà phê 45k hsbc hqua', now: { source: 'hsbc', date: { y: 2026, m: 8, d: 9 } } },
      ]);
      expect(JSON.stringify(r)).not.toContain(String(CHAT));
    });

    it('khoản đã hoàn tác trong Telegram thì tin cũ cho biết', async () => {
      const b = setup();
      const cookie = await b.signIn();
      await b.call('/web/api/entry', { cookie, body: say('/food ăn trưa 40k') });
      expect((await recall(b, cookie)).said[0]!.status).toBe('excel');
      await b.telegram('/undo');
      expect((await recall(b, cookie)).said[0]!.status).toBe('undone');
    });

    it('nhiều tin thì chia trang, không sót không trùng', async () => {
      const b = setup();
      const cookie = await b.signIn();
      const e = { category: 'food', description: 'x', source: null, date: { y: 2026, m: 8, d: 10 }, amount: 40000 } as const;
      for (let i = 1; i <= 45; i++) await enqueue(b.env.DB, CHAT, { ...e, entryId: `w-${i}` }, `web-${i}`, 'received', { said: `tin ${i}` });
      const pages: string[][] = [];
      for (let q: string | null = ''; q !== null;) {
        const r: Said = await recall(b, cookie, q);
        pages.unshift(r.said.map((m) => m.text));
        q = r.next === null ? null : `?before=${r.next}`;
      }
      expect(pages.map((x) => x.length)).toEqual([5, 20, 20]);
      expect(pages.flat()).toEqual(Array.from({ length: 45 }, (_, i) => `tin ${i + 1}`));
    });

    it('tài khoản khác không thấy; chưa đăng nhập 401; mốc bịa 400', async () => {
      const b = setup();
      await b.call('/web/api/entry', { cookie: await b.signIn(), body: say('/food ăn trưa 40k') });
      const other = await b.signIn(OTHER);
      expect((await recall(b, other)).said).toEqual([]);
      expect((await b.call('/web/api/said')).status).toBe(401);
      for (const q of ['x', '-1', '1%20OR%201=1', '']) expect((await b.call(`/web/api/said?before=${q}`, { cookie: other })).status).toBe(400);
    });

    it('đang khoá: chỉ bỏ khoá Ghi khoản thì vẫn không xem được tin cũ', async () => {
      const b = setup({ lock: true });
      const cookie = await b.signIn();
      b.sqlite.exec(`INSERT INTO web_lock_free VALUES (${CHAT}, 'ghi')`);
      expect((await b.call('/web/api/said', { cookie })).status).toBe(200);
      vi.setSystemTime(NOW + DAY);
      expect((await b.call('/web/api/frequent', { cookie })).status).toBe(200);
      expect((await b.call('/web/api/said', { cookie })).status).toBe(423);
    });
  });

  it('thêm nút ghi nhanh từ một tin', async () => {
    const { call, signIn, state } = setup();
    const cookie = await signIn();
    expect((await call('/web/api/quick', { cookie, body: say('/transport gửi xe 5k') })).status).toBe(200);
    expect(await (await call('/web/api/frequent', { cookie })).json()).toMatchObject([{ category: 'transport', description: 'gửi xe', amount: 5000 }]);
    expect(state.rows).toEqual([]);
  });
});

describe('số liệu', () => {
  it('tháng này: tổng, theo nhóm, so cùng kỳ', async () => {
    const { call, signIn } = setup();
    const r = await (await call('/web/api/month', { cookie: await signIn() })).json();
    expect(r).toMatchObject({
      title: 'Tháng 8', day: 10, total: 90000, income: 5000000,
      spend: [['Ăn uống sinh hoạt', 90000]], previous: { month: 7, now: 90000 },
    });
  });

  describe('thẻ và ví', () => {
    const on = (m: number, d: number) => (Date.UTC(2026, m - 1, d) - Date.UTC(1899, 11, 30)) / DAY;
    const row = (text: string, serial: number | string, amount: number) => [text, serial, amount];
    /** Sheet nào cũng trả về cùng các khoản này, nên khoản nào cũng chỉ được nằm trong tháng của nó một lần. */
    const sheets = (rows: unknown[][]) => {
      const before = vi.mocked(fetch).getMockImplementation()!;
      vi.mocked(fetch).mockImplementation(async (url, init) => {
        if (!String(url).includes('/usedRange')) return before(url, init);
        const month = Number(/Th%C3%A1ng%20(\d+)|Tháng (\d+)/.exec(String(url))!.slice(1).find(Boolean));
        const mine = rows.filter((r) => typeof r[1] === 'string' ? month === 8 : new Date(Date.UTC(1899, 11, 30) + Number(r[1]) * DAY).getUTCMonth() + 1 === month);
        return Response.json({ address: `S!A1:C${mine.length + 2}`, values: [['Ăn ngoài', '', ''], ['Mô tả', 'Ngày', 'số tiền'], ...mine] });
      });
    };
    type Due = { source: string; rule: unknown; older: number; undated: number; statements: Record<string, unknown>[] };
    const due = async (t: ReturnType<typeof setup>, cookie: string) =>
      await (await t.call('/web/api/due', { cookie })).json() as Due[];
    const set = (t: ReturnType<typeof setup>, cookie: string, body: unknown) => t.call('/web/api/due-set', { cookie, body });

    it('chưa đặt ngày → đủ bốn nguồn, không có kỳ nào', async () => {
      const t = setup();
      const r = await due(t, await t.signIn());
      expect(r.map((d) => [d.source, d.rule, d.statements])).toEqual(['hsbc', 'vpb', 'spl', 'zlp'].map((s) => [s, null, []]));
    });

    it('tách kỳ đã chốt, kỳ đang chạy và phần cũ hơn; đổi ngày sao kê thì chia lại, tổng không đổi', async () => {
      const t = setup();
      const cookie = await t.signIn();
      sheets([
        row('[hsbc] kỳ cũ', on(7, 2), 1000), row('[hsbc] đúng ngày chốt', on(8, 7), 20_000),
        row('[hsbc] sau ngày chốt', on(8, 8), 300_000), row('[hsbc] thiếu ngày', '', 7000), row('[vpb] thẻ khác', on(8, 8), 5),
      ]);
      await set(t, cookie, { source: 'hsbc', cutoffDay: 7, freeDays: 55 });
      t.sqlite.exec(`UPDATE pay_due SET paid_through = ${on(6, 30)}`);
      const [hsbc] = await due(t, cookie);
      expect(hsbc).toMatchObject({ rule: { cutoffDay: 7, freeDays: 55 }, older: 1000, undated: 7000 });
      expect(hsbc!.statements).toMatchObject([
        { first: '08/07', last: '07/08', due: '01/09', days: 22, closed: true, amount: 20_000 },
        { first: '08/08', last: '07/09', due: '02/10', closed: false, amount: 300_000 },
      ]);
      // Chốt ngày 8 thì khoản ngày 8 sang kỳ đã chốt. Mốc đã trả giữ nguyên nên phần cũ không mất.
      const r = await (await set(t, cookie, { source: 'hsbc', cutoffDay: 8, dueDay: 25 })).json() as Due;
      expect(r).toMatchObject({ rule: { cutoffDay: 8, dueDay: 25 }, older: 1000, statements: [{ due: '25/08', amount: 320_000 }, { amount: 0 }] });
    });

    it('chưa tới ngày chốt → một kỳ, báo chưa chốt', async () => {
      const t = setup();
      const cookie = await t.signIn();
      const r = await (await set(t, cookie, { source: 'vpb', cutoffDay: 26, dueDay: 28 })).json() as Due;
      expect(r.statements).toMatchObject([{ last: '26/08', due: '28/08', closed: false }]);
    });

    it('đặt ở trang web thì /han thấy; nguồn đặt từ Telegram vẫn nhắc về chat cũ', async () => {
      const t = setup();
      const cookie = await t.signIn();
      await t.telegram('/han hsbc 7 22', OTHER);
      await set(t, cookie, { source: 'hsbc', cutoffDay: 9, freeDays: 45 });
      await set(t, cookie, { source: 'spl', cutoffDay: 24, dueDay: 10 });
      await t.telegram('/han');
      expect(t.state.replies.at(-1)!.text).toContain('chốt 9, miễn lãi 45 ngày');
      expect(t.sqlite.prepare('SELECT source, chat_id FROM pay_due ORDER BY source').all().map((r: unknown) => Object.values(r as object)))
        .toEqual([['hsbc', OTHER], ['spl', CHAT]]);
    });

    it.each([
      { source: 'hsbc' }, { source: 'acb', cutoffDay: 7, freeDays: 55 }, { source: 'toString', cutoffDay: 7, freeDays: 55 },
      { source: 'hsbc', cutoffDay: 0, freeDays: 55 }, { source: 'hsbc', cutoffDay: 7.5, freeDays: 55 }, { source: 'hsbc', cutoffDay: '7', freeDays: 55 },
      { source: 'hsbc', cutoffDay: 7, freeDays: 20 }, { source: 'hsbc', cutoffDay: 7, dueDay: 32 }, { source: 'hsbc', cutoffDay: 7, dueDay: null },
    ])('ngày sai %j → 422, không lưu gì', async (body) => {
      const t = setup();
      const cookie = await t.signIn();
      expect((await set(t, cookie, body)).status).toBe(422);
      expect((await due(t, cookie)).every((d) => d.rule === null)).toBe(true);
    });

    it('đánh dấu chưa bút toán rồi bỏ dấu: khoản đổi kỳ, tổng giữ nguyên', async () => {
      const t = setup();
      const cookie = await t.signIn();
      const ids: string[] = [];
      for (const e of [entry({ source: 'hsbc' }), entry({ description: 'tiền mặt' })]) await t.call('/web/api/entry', { cookie, body: e });
      const list = async () => (await (await t.call('/web/api/history', { cookie })).json() as {
        entries: { id: string; canMark: boolean; unposted: boolean }[] }).entries;
      const before = await list();
      expect(before.map((e) => [e.canMark, e.unposted])).toEqual([[false, false], [true, false]]);
      ids.push(...before.map((e) => e.id));
      sheets([row('[hsbc] ăn trưa', on(8, 10), 40_000)]);
      await set(t, cookie, { source: 'hsbc', cutoffDay: 10, freeDays: 45 });
      const mark = (body: unknown) => t.call('/web/api/unposted', { cookie, body });
      const hsbc = async () => { const d = (await due(t, cookie))[0]! as Due & { later: number }; return [d.statements[0]!.amount, d.later]; };
      expect(await hsbc()).toEqual([40_000, 0]);
      expect((await mark({ id: ids[1], unposted: true })).status).toBe(200);
      expect(await hsbc()).toEqual([0, 40_000]);
      expect((await list())[1]!.unposted).toBe(true);
      expect((await mark({ id: ids[1], unposted: false })).status).toBe(200);
      expect(await hsbc()).toEqual([40_000, 0]);

      // Khoản trả ngay, khoản lạ, yêu cầu sai: không lưu gì.
      expect((await mark({ id: ids[0], unposted: true })).status).toBe(409);
      expect((await mark({ id: 'w-00000000', unposted: true })).status).toBe(404);
      for (const body of [{ id: ids[1] }, { id: ids[1], unposted: 1 }, { id: "w-' OR 1=1", unposted: true }, {}]) {
        expect((await mark(body)).status).toBe(400);
      }
      expect((await t.call('/web/api/unposted', { body: { id: ids[1], unposted: true } })).status).toBe(401);
      expect(t.sqlite.prepare('SELECT * FROM unposted').all()).toEqual([]);
    });

    it('OneDrive lỗi → vẫn lưu, số tiền để trống', async () => {
      const t = setup();
      const cookie = await t.signIn();
      t.state.graphDown = true;
      const r = await set(t, cookie, { source: 'hsbc', cutoffDay: 7, freeDays: 55 });
      expect([r.status, await r.json()]).toEqual([200, expect.objectContaining({ statements: [expect.objectContaining({ due: '01/09', amount: null }), expect.objectContaining({ amount: null })] })]);
    });
  });

  describe('khoản đang nợ', () => {
    interface Shown { id: string; status: string; canOwe: boolean; owe: unknown; now: { description: string; amount: number; category: string } }
    type List = { entries: Shown[]; owing: { count: number; total: number; names: string[] } };
    async function book(...entries: object[]) {
      const t = setup();
      // Mỗi bảng một danh sách dòng, sắp và xoá được, để kiểm dòng cuối cùng trong từng bảng.
      const tables: Record<string, unknown[][]> = {};
      const before = vi.mocked(fetch).getMockImplementation()!;
      vi.mocked(fetch).mockImplementation(async (url, init) => {
        const name = /tables\/([^/]+)/.exec(String(url))?.[1];
        if (!name || t.state.graphDown) return before(url, init);
        const rows = (tables[name] ??= []);
        const at = Number(/itemAt\(index=(\d+)\)/.exec(String(url))?.[1]);
        const values = init?.body ? (JSON.parse(init.body as string) as { values?: unknown[][] }).values?.[0] : undefined;
        if (String(url).endsWith('/rows/add')) return Response.json({ index: rows.push(values!.map((v) => v ?? '')) - 1 });
        if (String(url).endsWith('/sort/apply')) rows.sort((a, b) => (Number(a[1]) || Infinity) - (Number(b[1]) || Infinity) || 0);
        if (init?.method === 'DELETE') rows.splice(at, 1);
        if (init?.method === 'PATCH' && values) rows[at] = rows[at]!.map((old, k) => values[k] ?? old);
        return Response.json({ values: rows });
      });
      const cookie = await t.signIn();
      for (const e of entries) await t.call('/web/api/entry', { cookie, body: entry(e as Record<string, unknown>) });
      const list = async (q = '') => await (await t.call(`/web/api/history${q}`, { cookie })).json() as List;
      const post = async (path: string, body: unknown) => {
        const r = await t.call(`/web/api/${path}`, { cookie, body });
        return { ...await r.json() as Partial<Shown> & { error?: string }, code: r.status };
      };
      const id = (await list()).entries[0]!.id;
      /** Bỏ các dòng trống bot thêm ở đáy bảng. */
      const rows = (table: string) => (tables[table] ?? []).filter((r) => r[0]).map(([text, , amount]) => [text, amount]);
      return { ...t, cookie, rows, tables, list, id, owe: (b: object) => post('owe', { id, ...b }), pay: (paid: unknown) => post('owe-paid', { id, paid }), post };
    }
    const refunds = async (t: Awaited<ReturnType<typeof book>>) => (await t.list()).entries.filter((e) => e.now.category === 'income');

    it('chỉ bật là xong: không tên, nợ cả khoản; sửa tên và số nợ riêng từng cái; tắt thì hết', async () => {
      const t = await book({ amount: '600k', description: 'lẩu' });
      expect((await t.list()).owing).toEqual({ count: 0, total: 0, names: [] });
      expect(await t.owe({ on: true })).toMatchObject({ code: 200, canOwe: true, owe: { who: '', amount: 600_000, paid: false } });
      expect((await t.owe({ on: true, amount: '250.000đ' })).owe).toEqual({ who: '', amount: 250_000, paid: false });
      expect((await t.owe({ on: true, who: '  Hà ' })).owe).toEqual({ who: 'Hà', amount: 250_000, paid: false });
      expect((await t.list()).owing).toEqual({ count: 1, total: 250_000, names: ['Hà'] });
      expect((await t.owe({ on: true, amount: null, who: '' })).owe).toEqual({ who: '', amount: 600_000, paid: false });
      expect((await t.owe({ on: false })).owe).toBeNull();
      expect((await t.list()).owing.count).toBe(0);
      expect(t.rows('income_8')).toEqual([]);
    });

    it('đã trả: khoản chi giữ nguyên, Thu nhập thêm đúng một dòng dù bấm nhiều lần', async () => {
      const t = await book({ amount: '600k', description: 'lẩu', date: '2026-08-01' });
      await t.owe({ on: true, who: 'Hà', amount: '250k' });
      const both = await Promise.all([t.pay(true), t.pay(true)]);
      expect(both.map((r) => [r.code, r.owe])).toEqual(Array(2).fill([200, { who: 'Hà', amount: 250_000, paid: true }]));
      await t.pay(true);
      expect([t.rows('food_8'), t.rows('income_8')]).toEqual([[['lẩu', 600_000]], [['tiền hoàn Hà: lẩu', 250_000]]]);
      // Tiền hoàn ghi ngày nhận, không phải ngày tiêu.
      expect(Number(t.tables.income_8![0]![1]) - Number(t.tables.food_8![0]![1])).toBe(9);
      expect((await t.list()).owing).toMatchObject({ count: 0, total: 0 });
      // Đang là đã trả thì không sửa hay bỏ dấu được.
      for (const b of [{ on: false }, { on: true, amount: '1k' }]) expect((await t.owe(b)).code).toBe(409);
    });

    it('không ghi tên thì dòng tiền hoàn không có tên', async () => {
      const t = await book({ description: 'lẩu' });
      await t.owe({ on: true });
      await t.pay(true);
      expect(t.rows('income_8')).toEqual([['tiền hoàn: lẩu', 40_000]]);
    });

    it('hoàn tác "đã trả": bỏ dòng tiền hoàn, nợ mở lại, trả lần nữa vẫn được', async () => {
      const t = await book({ amount: '600k', description: 'lẩu' });
      // Chưa vào Excel: bỏ ngay trong hàng đợi.
      await t.owe({ on: true });
      t.state.graphDown = true;
      await t.pay(true);
      t.state.graphDown = false;
      vi.setSystemTime(NOW + 60_000);
      const r = await t.pay(false);
      expect([r.code, r.owe]).toEqual([200, { who: '', amount: 600_000, paid: false }]);
      expect((await refunds(t)).map((e) => e.status)).toEqual(['undone']);
      expect((await t.pay(true)).owe).toMatchObject({ paid: true });
      expect((await refunds(t)).map((e) => e.status)).toEqual(['excel', 'undone']);
      expect(t.rows('income_8')).toHaveLength(1);
      // Bỏ dấu rồi đánh dấu lại cũng không bị coi là bấm trùng.
      await t.pay(false);
      expect(t.rows('income_8')).toEqual([]);
      await t.owe({ on: false });
      vi.setSystemTime(NOW + 120_000);
      await t.owe({ on: true });
      await t.pay(true);
      expect((await refunds(t)).filter((e) => e.status !== 'undone')).toHaveLength(1);
    });

    it('hoàn tác tiền hoàn bằng nút trong Telegram thì nợ cũng mở lại', async () => {
      const t = await book({ description: 'lẩu' });
      await t.owe({ on: true });
      await t.pay(true);
      const [refund] = await refunds(t);
      await t.press(`e:${refund!.id}:undo`);
      expect((await t.list('?id=' + t.id) as unknown as Shown).owe).toMatchObject({ paid: false });
      expect((await t.list()).owing.count).toBe(1);
    });

    it('sửa tiền của khoản: nợ cả khoản thì theo, nợ riêng thì không vượt quá khoản; hoàn tác khoản thì hết nợ', async () => {
      const t = await book({ amount: '600k' }, { amount: '500k', description: 'vé' });
      const [ve, com] = (await t.list()).entries;
      await t.post('owe', { id: ve!.id, on: true });
      await t.post('owe', { id: com!.id, on: true, amount: '400k' });
      for (const e of [ve!, com!]) await t.press(`e:${e.id}:set:300000`);
      expect((await t.list('?owe=1')).entries.map((e) => e.owe)).toEqual([300_000, 300_000].map((amount) => ({ who: '', amount, paid: false })));
      await t.press(`e:${ve!.id}:undo`);
      expect((await t.list('?owe=1')).entries.map((e) => e.id)).toEqual([com!.id]);
      expect((await t.list()).entries[0]).toMatchObject({ canOwe: false, owe: null });
    });

    it('khoản nợ cũ ngoài trang đầu vẫn có trong tổng và khi chỉ xem nợ', async () => {
      const t = await book({ amount: '70k', description: 'cũ' });
      await t.owe({ on: true, who: 'Tú' });
      for (let i = 0; i < 9; i++) await t.call('/web/api/entry', { cookie: t.cookie, body: entry() });
      const first = await t.list();
      expect(first.entries.some((e) => e.id === t.id)).toBe(false);
      expect(first.owing).toEqual({ count: 1, total: 70_000, names: ['Tú'] });
      expect((await t.list('?owe=1')).entries.map((e) => e.id)).toEqual([t.id]);
    });

    it('yêu cầu sai, khoản thu, khoản lạ, chưa đăng nhập: không lưu gì', async () => {
      const t = await book({ category: 'income', description: 'lương' }, { amount: '40k' });
      const [, income] = (await t.list()).entries;
      expect((await t.owe({ on: true, amount: '50k' })).error).toContain('chỉ có 40.000đ');
      for (const amount of ['', 'abc', '2500', '-5k', '0']) expect((await t.owe({ on: true, amount })).code).toBe(422);
      expect((await t.owe({ on: true, who: 'x'.repeat(41) })).code).toBe(422);
      for (const b of [{}, { on: 1 }, { on: true, who: 5 }, { on: true, amount: 5 }]) expect((await t.owe(b)).code).toBe(400);
      expect((await t.post('owe', { id: income!.id, on: true })).code).toBe(409);
      expect((await t.post('owe', { id: 'w-00000000', on: true })).code).toBe(404);
      expect((await t.post('owe', { id: "w-' OR 1=1", on: true })).code).toBe(400);
      expect((await t.pay('x')).code).toBe(400);
      expect((await t.pay(true)).code).toBe(409);
      for (const p of ['owe', 'owe-paid']) expect((await t.call(`/web/api/${p}`, { body: { id: t.id, on: true, paid: true } })).status).toBe(401);
      expect(t.sqlite.prepare('SELECT * FROM owe').all()).toEqual([]);
      expect(t.rows('income_8')).toEqual([['lương', 40_000]]);
    });
  });

  it('khoản hay ghi: gộp các tháng, tách nguồn, chỉ lấy khoản từ 2 lần', async () => {
    const { call, signIn, sqlite } = setup();
    const add = sqlite.prepare('INSERT INTO write_log (table_name, description, amount, created_at) VALUES (?, ?, ?, ?)');
    add.run('transport_7', 'gửi xe', 5000, NOW - 20 * DAY);
    add.run('transport_8', 'Gửi xe', 5000, NOW - DAY);
    add.run('eat_out_8', '[hsbc] cà phê', 45000, NOW - DAY);
    add.run('eat_out_8', '[hsbc] cà phê', 45000, NOW - 2 * DAY);
    add.run('food_8', 'một lần', 1000, NOW);
    add.run('food_2', 'quá cũ', 1000, NOW - 100 * DAY);
    add.run('food_2', 'quá cũ', 1000, NOW - 100 * DAY);
    const r = await (await call('/web/api/frequent', { cookie: await signIn() })).json() as unknown[];
    expect(r).toHaveLength(2);
    expect(r).toContainEqual({ id: expect.stringMatching(/^[\w-]{16}$/), category: 'eat_out', description: 'cà phê', amount: 45000, source: 'hsbc' });
    expect(r).toContainEqual(expect.objectContaining({ category: 'transport', amount: 5000, source: null }));
  });

  describe('vị trí các khoản hay ghi', () => {
    const start = async (o = {}) => {
      const s = setup(o);
      const add = s.sqlite.prepare('INSERT INTO write_log (table_name, description, amount, created_at) VALUES (?, ?, ?, ?)');
      const log = (text: string, times: number) => { for (let i = 0; i < times; i++) add.run('food_8', text, 40000, NOW); };
      for (const [i, text] of ['a', 'b', 'c', 'd', 'e', 'f'].entries()) log(text, 9 - i);
      log('Ăn trưa', 2);
      const cookie = await s.signIn();
      const list = async (as = cookie) => await (await s.call('/web/api/frequent', { cookie: as })).json() as { id: string; description: string }[];
      const names = async (as = cookie) => (await list(as)).map((f) => f.description);
      return { ...s, cookie, list, names, log };
    };

    it('chưa kéo gì: ăn trưa đứng đầu dù ghi ít nhất, còn lại theo số lần', async () => {
      expect(await (await start()).names()).toEqual(['Ăn trưa', 'a', 'b', 'c', 'd', 'e']);
    });

    it.each([true, false])('kéo xong thì giữ đúng thứ tự đó (đã chạy migration: %s); khoản mới đứng cuối', async (migrated) => {
      const { call, cookie, list, names, log, sqlite } = await start({ migrated });
      const ids = (await list()).map((f) => f.id).reverse();
      expect((await call('/web/api/order', { cookie, body: { ids } })).status).toBe(200);
      expect(await names()).toEqual(['e', 'd', 'c', 'b', 'a', 'Ăn trưa']);
      log('mới', 20);
      expect(await names()).toEqual(['d', 'c', 'b', 'a', 'Ăn trưa', 'mới']);
      expect(JSON.stringify(sqlite.prepare('SELECT * FROM web_order').all())).not.toContain('trưa');
    });

    it('chưa đăng nhập → 401; trang khác → 403; id bịa → 400; không lưu gì', async () => {
      const { call, cookie, list, sqlite } = await start();
      const ids = (await list()).map((f) => f.id);
      expect((await call('/web/api/order', { body: { ids } })).status).toBe(401);
      expect((await call('/web/api/order', { cookie, body: { ids }, headers: { origin: 'https://evil.example' } })).status).toBe(403);
      for (const bad of [undefined, [], 'x', [1], ["'; DROP TABLE web_order"], Array(19).fill(ids[0]), [null]]) {
        expect((await call('/web/api/order', { cookie, body: { ids: bad } })).status).toBe(400);
      }
      expect(sqlite.prepare('SELECT * FROM web_order').all()).toEqual([]);
    });

    const quick = (o: Record<string, unknown> = {}) => entry({ description: 'gửi xe', amount: '5k', category: 'transport', ...o });

    it.each([true, false])('xoá thì hàng ngắn lại, không có khoản khác thế chỗ; lấy lại thì về đúng chỗ cũ (migration: %s)', async (migrated) => {
      const { call, cookie, list, names, log } = await start({ migrated });
      const { id } = (await list()).find((f) => f.description === 'b')!;
      expect((await call('/web/api/quick-hide', { cookie, body: { id } })).status).toBe(200);
      expect(await names()).toEqual(['Ăn trưa', 'a', 'c', 'd', 'e']);
      log('b', 1);
      expect(await names()).not.toContain('b');
      await call('/web/api/quick-hide', { cookie, body: { id, undo: true } });
      expect(await names()).toEqual(['Ăn trưa', 'a', 'b', 'c', 'd', 'e']);
    });

    it('tự thêm: đứng cuối, không ghi vào Excel, kéo được, xoá rồi lấy lại vẫn còn', async () => {
      const { call, cookie, list, names, state } = await start();
      const add = async (o = {}) => await (await call('/web/api/quick', { cookie, body: quick(o) })).json() as { id: string; status: string };
      const { id, status } = await add({ source: 'hsbc' });
      expect(status).toBe('added');
      expect(state.rows).toEqual([]);
      expect((await list()).at(-1)).toEqual({ id, category: 'transport', source: 'hsbc', description: 'gửi xe', amount: 5000 });
      expect((await add({ source: 'hsbc', description: 'Gửi xe', amount: '5' })).status).toBe('exists');
      expect((await add({ category: 'food', description: 'a', amount: '40k', source: null })).status).toBe('exists');
      const ids = (await list()).map((f) => f.id);
      expect((await call('/web/api/order', { cookie, body: { ids: [id, ...ids.slice(0, -1)] } })).status).toBe(200);
      expect((await names())[0]).toBe('gửi xe');
      await call('/web/api/quick-hide', { cookie, body: { id } });
      expect(await names()).not.toContain('gửi xe');
      await call('/web/api/quick-hide', { cookie, body: { id, undo: true } });
      expect((await names())[0]).toBe('gửi xe');
    });

    it('thêm lại khoản đã xoá thì hiện lại', async () => {
      const { call, cookie, list, names } = await start();
      const { id } = (await list()).find((f) => f.description === 'b')!;
      await call('/web/api/quick-hide', { cookie, body: { id } });
      await call('/web/api/quick', { cookie, body: quick({ category: 'food', description: 'b', amount: '40k' }) });
      expect(await names()).toContain('b');
    });

    it('khoản không hợp lệ hoặc số chưa rõ → 422; tối đa 12 khoản tự thêm', async () => {
      const { call, cookie, sqlite, list } = await start();
      const add = (o: Record<string, unknown>) => call('/web/api/quick', { cookie, body: quick(o) });
      for (const bad of [{ description: '=1+1' }, { description: '' }, { amount: 'x' }, { category: 'nope' }, { category: 'income', source: 'hsbc' }]) {
        expect((await add(bad)).status).toBe(422);
      }
      expect(await (await add({ amount: '3000' })).json()).toEqual({ choices: [3000, 3000000] });
      expect(sqlite.prepare('SELECT * FROM web_quick').all()).toEqual([]);
      for (let i = 0; i < 12; i++) expect((await add({ description: `xe ${i}` })).status).toBe(200);
      const full = await add({ description: 'xe 12' });
      expect([full.status, (await full.json() as { error: string }).error]).toEqual([422, expect.stringContaining('đầy')]);
      expect(await list()).toHaveLength(18);
      expect((await call('/web/api/order', { cookie, body: { ids: (await list()).map((f) => f.id) } })).status).toBe(200);
    });

    it('mỗi tài khoản một hàng riêng: không thấy, không xoá được của nhau', async () => {
      const { call, cookie, signIn, names, sqlite } = await start();
      const other = await signIn(OTHER);
      const { id } = await (await call('/web/api/quick', { cookie, body: quick() })).json() as { id: string };
      expect(await names(other)).not.toContain('gửi xe');
      for (const undo of [false, true]) await call('/web/api/quick-hide', { cookie: other, body: { id, undo } });
      expect(await names()).toContain('gửi xe');
      expect(sqlite.prepare('SELECT * FROM web_quick').all()).toHaveLength(1);
    });

    it.each([['quick', quick()], ['quick-hide', { id: 'aaaaaaaaaaaaaaaa' }]])('%s: chưa đăng nhập → 401; trang khác → 403; rác → 400', async (path, body) => {
      const { call, cookie, sqlite } = await start();
      expect((await call(`/web/api/${path}`, { body })).status).toBe(401);
      expect((await call(`/web/api/${path}`, { cookie, body, headers: { origin: 'https://evil.example' } })).status).toBe(403);
      expect((await call('/web/api/quick-hide', { cookie, body: { id: "' OR 1=1 --" } })).status).toBe(400);
      // id đúng dạng nhưng không có thật: không để lại dòng nào.
      await call('/web/api/quick-hide', { cookie, body: { id: 'aaaaaaaaaaaaaaaa' } });
      expect(sqlite.prepare('SELECT * FROM web_quick').all()).toEqual([]);
    });
  });
});

type Sql = { prepare: (sql: string) => { run: (...a: unknown[]) => unknown } };
let made = 0;
/** Một dòng đang có trong sổ. `day`: cách ngày 10/08/2026 mấy ngày. */
function book(sqlite: Sql, category: string, description: string, { day = 0, amount = 1 } = {}): string {
  const id = `w-so-${++made}`;
  sqlite.prepare('INSERT INTO expense VALUES (?, 2026, 8, ?, ?, ?, ?, ?)').run(id, category, description, 46244 + day, amount, NOW);
  return id;
}
const event = (sqlite: Sql, id: string, action: string, detail: unknown, at = NOW) =>
  sqlite.prepare('INSERT INTO entry_event (entry_id, chat_id, action, detail, created_at) VALUES (?, 111, ?, ?, ?)').run(id, action, JSON.stringify(detail), at);

describe('đọc ảnh biên lai', () => {
  const IMAGE = 'data:image/jpeg;base64,/9j/AAAA';
  const GOOD = {
    amount: '85.000đ', description: 'ăn trưa', date: '2026-08-09', category: 'eat_out', category_sure: true, source: null,
  };
  const { category_sure: _sure, ...GOOD_FIELDS } = GOOD;
  const READ = { ...GOOD_FIELDS, amount: 85_000 };
  interface Slip { id: string; state: string; entry: Record<string, unknown>; error?: string | null; image: boolean; thumb?: string; twin: unknown }
  async function start(answer: unknown = GOOD) {
    const t = setup();
    const run = vi.fn(async (_model: string, _input: unknown) => {
      if (answer instanceof Error) throw answer;
      return { choices: [{ message: { content: typeof answer === 'string' ? answer : JSON.stringify(answer) } }] };
    });
    t.env.AI = { run } as unknown as Ai;
    const cookie = await t.signIn();
    const read = async (image: unknown = IMAGE) => {
      const id = crypto.randomUUID();
      const r = await t.call('/web/api/slip', { cookie, body: { id, image, thumb: IMAGE } });
      if (r.status !== 200) return { id, status: r.status, body: {} as Record<string, unknown>, error: null, state: null };
      const s = (await list()).find((x) => x.id === id)!;
      return { id, status: 200, body: s.entry, error: s.error, state: s.state };
    };
    const list = async (brief = '') => (await t.call(`/web/api/slips${brief}`, { cookie })).json<Slip[]>();
    const post = async (path: string, body: unknown, as = cookie) => {
      const r = await t.call(`/web/api/${path}`, { cookie: as, body });
      return { status: r.status, body: await r.json() as Record<string, unknown> };
    };
    const cron = () => worker.scheduled({ cron: '* * * * *', scheduledTime: Date.now() } as ScheduledController, t.env);
    return { ...t, run, cookie, read, list, post, cron };
  }

  it('tờ nằm chờ với các ô đã đọc, không ghi gì vào Excel và không nhắn gì vào Telegram', async () => {
    const { read, run, state } = await start();
    const told = state.replies.length;
    expect(await read()).toMatchObject({ state: 'ready', body: { ...READ, unsure: [] } });
    expect(JSON.stringify(run.mock.calls[0]![1])).toContain(IMAGE);
    expect(state.rows).toEqual([]);
    expect(state.replies).toHaveLength(told);
  });

  it('chưa đăng nhập → 401; trang khác → 403; không phải ảnh JPEG hoặc quá lớn → 400; đều không hỏi AI', async () => {
    const { call, cookie, read, run } = await start();
    expect((await call('/web/api/slip', { body: { id: crypto.randomUUID(), image: IMAGE, thumb: IMAGE } })).status).toBe(401);
    expect((await call('/web/api/slip', { cookie, body: { id: crypto.randomUUID(), image: IMAGE, thumb: IMAGE }, headers: { origin: 'https://evil.example' } })).status).toBe(403);
    for (const image of [null, 1, '', 'https://evil.example/a.jpg', 'data:image/svg+xml;base64,AAAA', `${IMAGE}"`, `data:image/jpeg;base64,${'A'.repeat(1_600_000)}`]) {
      expect((await read(image)).status).toBe(400);
    }
    expect(run).not.toHaveBeenCalled();
  });

  it('ô nào AI trả lời sai dạng thì để trống; nhóm thì để Linh tinh, ngày thì lấy ngày gửi và đánh dấu chưa chắc', async () => {
    const { read } = await start({
      amount: 'khoảng 85', description: '=HYPERLINK("x")', date: '2026-08-11', category: 'an_choi', source: 'hsbc',
    });
    expect((await read()).body).toEqual({ amount: null, description: null, date: '2026-08-10', category: 'other', source: 'hsbc', unsure: ['date'] });
  });

  it('ngày quá cũ, không có thật, hoặc của năm chưa có file → lấy ngày gửi ảnh, đánh dấu chưa chắc', async () => {
    for (const date of ['2025-08-09', '2026-02-30', '09/08/2026', 20260809]) {
      expect((await (await start({ ...GOOD, date })).read()).body).toMatchObject({ date: '2026-08-10', unsure: ['date'] });
    }
  });

  it('nguồn trả sau chỉ giữ cho nhóm chi tiêu', async () => {
    expect((await (await start({ ...GOOD, source: 'zlp' })).read()).body.source).toBe('zlp');
    expect((await (await start({ ...GOOD, category: 'income', source: 'zlp' })).read()).body.source).toBeNull();
  });

  it('nhóm: mô tả từng ghi thì theo nhóm hay dùng nhất, chưa từng thì theo AI; AI được xem các khoản đã ghi, không có số tiền', async () => {
    const { sqlite, read, run } = await start({ ...GOOD, description: 'NV' });
    for (const [category, d] of [['force', 'nv'], ['force', '[zlp] nv'], ['other', 'nv'], ['transport', 'gửi xe'], ['Nhóm lạ', 'nv']]) book(sqlite, category!, d!, { amount: 7_654_321 });
    expect((await read()).body).toMatchObject({ description: 'NV', category: 'force' });
    const asked = JSON.stringify(run.mock.calls[0]![1]);
    expect(asked).toContain('gửi xe');
    expect(asked).not.toContain('7654321');
    expect((await (await start(GOOD)).read()).body.category).toBe('eat_out');
  });

  it('nhóm: AI phải đoán thì để Linh tinh, trừ khi mô tả này từng ghi rồi', async () => {
    for (const category_sure of [false, undefined, 'true']) {
      const { sqlite, read } = await start({ ...GOOD, category_sure });
      expect((await read()).body).toMatchObject({ ...READ, category: 'other' });
      book(sqlite, 'force', 'ăn trưa');
      expect((await read()).body.category).toBe('force');
    }
  });

  it('nhóm: đổi nhóm một lần là lần sau theo nhóm mới, dù trước đó ghi nhóm cũ nhiều lần', async () => {
    const at = NOW - DAY;
    const fixes: [string, unknown][] = [
      ['category', { from: 'other', to: 'force' }],
      ['reverted', { from: { category: 'other' }, to: { category: 'force' } }],
      ['excel_edited', { from: { category: 'other' }, to: { category: 'force' } }],
      ['received', { category: 'force', fixed: true }],
    ];
    for (const [action, detail] of fixes) {
      const { sqlite, read, run } = await start({ ...GOOD, description: 'TIEN NHA' });
      for (let i = 1; i <= 4; i++) book(sqlite, 'other', 'tiền nhà', { day: -i });
      book(sqlite, 'transport', 'gửi xe');
      expect((await read()).body.category).toBe('other');
      const id = book(sqlite, 'force', 'tiền nhà', { day: -5 });
      event(sqlite, id, action, detail, at);
      expect((await read()).body.category).toBe('force');
      const asked = JSON.stringify(run.mock.calls.at(-1)![1]);
      expect(asked.indexOf('tiền nhà')).toBeLessThan(asked.indexOf('gửi xe'));
      // Sau lần đổi đó lại ghi nhóm khác nhiều hơn thì theo thói quen mới.
      for (let i = 0; i < 2; i++) event(sqlite, book(sqlite, 'saving', 'tiền nhà', { day: 0 }), 'received', {}, NOW);
      expect((await read()).body.category).toBe('saving');
    }
  });

  it('nhóm: sửa số tiền hay sửa mô tả trong Excel không phải là đổi nhóm; khoản đã xoá thì không tính', async () => {
    const { sqlite, read } = await start();
    for (let i = 0; i < 2; i++) book(sqlite, 'food', 'ăn trưa', { day: -9 });
    const id = book(sqlite, 'other', 'ăn trưa', { day: -8 });
    event(sqlite, id, 'amount', { from: 1, to: 2 });
    event(sqlite, id, 'excel_edited', { from: { category: 'other' }, to: { category: 'other' } });
    expect((await read()).body.category).toBe('food');
    sqlite.exec("DELETE FROM expense WHERE category = 'food'");
    expect((await read()).body.category).toBe('other');
  });

  it('nhóm: đổi nhóm AI chọn rồi mới xác nhận tờ → nhật ký nhớ, lịch sử khoản không lẫn gì lạ', async () => {
    const { read, post, sqlite } = await start({ ...GOOD, category: 'food' });
    const { id } = await read();
    await post('slip-edit', { id, category: 'eat_out' });
    await post('slip-save', { id });
    const kept = await read();
    await post('slip-save', { id: kept.id });
    const details = sqlite.prepare("SELECT detail FROM entry_event WHERE action = 'received' ORDER BY id").all().map((r: { detail: string }) => JSON.parse(r.detail));
    expect(details.map((d: { fixed?: true }) => d.fixed)).toEqual([true, undefined]);
    expect(JSON.stringify(sqlite.prepare('SELECT payload_json FROM outbox').all())).not.toContain('fixed');
  });

  describe('tờ nghi trùng', () => {
    const twinOf = async (t: { list: () => Promise<Slip[]> }) => (await t.list())[0]!.twin;

    it.each([
      ['cùng ngày, cùng số tiền, mô tả khác hẳn', { category: 'food', d: '[hsbc] cơm gà' }, {}, { description: 'cơm gà', date: '2026-08-09' }],
      ['lệch một ngày mà khác mô tả', { category: 'food', d: 'cơm gà', day: 0 }, {}, null],
      ['lệch một ngày, giống mô tả không dấu', { category: 'food', d: 'an trua', day: -2 }, {}, { description: 'an trua', date: '2026-08-08' }],
      ['lệch một ngày, ngày của tờ chỉ là đoán', { category: 'food', d: 'cơm gà', day: -1 }, { date: null }, { description: 'cơm gà', date: '2026-08-09' }],
      ['khác số tiền', { category: 'food', d: 'ăn trưa', amount: 84_999 }, {}, null],
      ['lệch hai ngày', { category: 'food', d: 'ăn trưa', day: -3 }, {}, null],
    ])('%s', async (_name, row, answer, twin) => {
      const t = await start({ ...GOOD, ...answer });
      const { category, d, ...more } = row as { category: string; d: string; day?: number; amount?: number };
      const id = book(t.sqlite, category, d, { day: -1, amount: 85_000, ...more });
      await t.read();
      expect(await twinOf(t)).toEqual(twin && { id, ...twin });
    });

    it('có hai khoản khớp thì nêu khoản giống mô tả', async () => {
      const t = await start();
      book(t.sqlite, 'food', 'aaa', { day: -1, amount: 85_000 });
      const id = book(t.sqlite, 'food', 'Ăn trưa', { day: -1, amount: 85_000 });
      book(t.sqlite, 'food', 'zzz', { day: -1, amount: 85_000 });
      await t.read();
      expect(await twinOf(t)).toMatchObject({ id });
    });

    it('khoản còn chờ vào Excel cũng tính; sửa số tiền của tờ thì lời nhắc đổi theo', async () => {
      const t = await start();
      await enqueue(t.env.DB, CHAT, { category: 'food', description: 'cơm', amount: 90_000, date: { y: 2026, m: 8, d: 9 }, source: null, entryId: 'w-cho' });
      const { id } = await t.read();
      expect(await twinOf(t)).toBeNull();
      expect((await t.post('slip-edit', { id, amount: '90k' })).body.twin).toEqual({ id: 'w-cho', description: 'cơm', date: '2026-08-09' });
      expect((await t.post('slip-edit', { id, amount: '91k' })).body.twin).toBeNull();
    });

    it('chia sẻ một biên lai hai lần: báo ở tờ gửi sau; ghi tờ đầu rồi thì tờ sau bị giữ lại nhắc, xác nhận lần nữa mới ghi', async () => {
      const t = await start();
      // Tháng này đã được chép: khoản vào Excel rồi thì sang bảng khoản.
      t.sqlite.prepare("INSERT INTO sheet_copy (year, month, address, values_json, synced_at) VALUES (2026, 8, 'S!A1:O3', ?, ?)")
        .run(JSON.stringify([['Ăn ngoài', '', ''], ['Mô tả', 'Ngày', 'số tiền'], ['cơm', 46244, 90000]]), NOW);
      const a = await t.read();
      vi.setSystemTime(NOW + 1000);
      const b = await t.read();
      expect((await t.list()).map((s) => [s.id, s.twin])).toEqual([[b.id, { id: a.id, waiting: true }], [a.id, null]]);
      expect((await t.post('slip-save', { id: a.id, twin: null })).status).toBe(200);
      const held = await t.post('slip-save', { id: b.id, twin: a.id });
      expect(held).toMatchObject({ status: 409, body: { twin: { description: 'ăn trưa', date: '2026-08-09' } } });
      expect(await t.list()).toHaveLength(1);
      expect((await t.post('slip-save', { id: b.id, twin: (held.body.twin as { id: string }).id })).status).toBe(200);
      expect(t.state.rows.filter((x) => x[0])).toHaveLength(2);
    });

    it('tờ của tài khoản khác không lộ qua lời nhắc; tìm trùng hỏng thì vẫn xem và ghi được', async () => {
      const t = await start();
      const other = await t.signIn(OTHER);
      await t.call('/web/api/slip', { cookie: other, body: { id: crypto.randomUUID(), image: IMAGE, thumb: IMAGE } });
      vi.setSystemTime(NOW + 1000);
      const { id } = await t.read();
      expect(await twinOf(t)).toBeNull();
      t.sqlite.exec('DROP TABLE expense');
      expect(await twinOf(t)).toBeNull();
      expect((await t.post('slip-save', { id, twin: null })).status).toBe(200);
    });
  });

  it('ba nhóm hay ghi nhất trong 90 ngày, gộp các tháng; chưa đủ thì thêm nhóm quen', async () => {
    const { call, cookie, sqlite } = await start();
    const top = async () => (await call('/web/api/top-categories', { cookie })).json();
    expect(await top()).toEqual(['food', 'eat_out', 'force']);
    const log = sqlite.prepare("INSERT INTO write_log (created_at, table_name, row_index, description, amount) VALUES (?, ?, 0, 'x', 1)");
    for (const table of ['transport_7', 'transport_8', 'transport_8', 'la_8', 'other_8', 'other_8', 'eat_out_8']) log.run(NOW - DAY, table);
    for (let i = 0; i < 9; i++) log.run(NOW - 91 * DAY, 'saving_5');
    expect(await top()).toEqual(['transport', 'other', 'eat_out']);
    expect((await call('/web/api/top-categories')).status).toBe(401);
  });

  it('AI viết thêm lời quanh JSON thì vẫn đọc được', async () => {
    expect((await (await start(`Đây:\n\`\`\`json\n${JSON.stringify(GOOD)}\n\`\`\``)).read()).body.amount).toBe(85_000);
  });

  it('AI lỗi, trả lời linh tinh, hoặc hết lượt miễn phí → tờ vẫn nằm chờ kèm lý do; log không có nội dung ảnh', async () => {
    expect(await (await start(new Error('503'))).read()).toMatchObject({ state: 'stuck', error: expect.stringContaining('chưa đọc được') });
    expect(await (await start('Biên lai của NGUYEN VAN A')).read()).toMatchObject({ state: 'stuck' });
    expect(await (await start(new Error('3036: you have used up your daily free allocation'))).read())
      .toMatchObject({ state: 'stuck', error: expect.stringContaining('Hết lượt AI miễn phí') });
    const log = JSON.stringify(vi.mocked(console.error).mock.calls);
    expect(log).not.toMatch(/NGUYEN VAN A|base64/);
  });

  describe('AI dự phòng', () => {
    const reply = (answer: unknown) => ({ choices: [{ message: { content: JSON.stringify(answer) } }] });
    const never = () => new Promise<never>(() => {});
    /** Gọi đọc ảnh rồi cho đồng hồ chạy `ms`. */
    async function readAfter(t: Awaited<ReturnType<typeof start>>, ms: number) {
      vi.useFakeTimers({ now: NOW, toFake: ['Date', 'setTimeout', 'clearTimeout'] });
      const r = t.read();
      while (!t.run.mock.calls.length) await new Promise((next) => { setImmediate(next); });
      await vi.advanceTimersByTimeAsync(ms);
      return r;
    }

    it('AI chính trả lời ngay thì không hỏi AI dự phòng', async () => {
      const t = await start();
      expect((await t.read()).state).toBe('ready');
      expect(t.run).toHaveBeenCalledTimes(1);
    });

    it('AI chính treo → sau 6 giây AI dự phòng đọc thay, nhận đúng ảnh đó', async () => {
      const t = await start();
      t.run.mockImplementation(async (model) => (model.includes('gemma') ? never() : { response: JSON.stringify(GOOD) } as never));
      expect(await readAfter(t, 6_100)).toMatchObject({ state: 'ready', body: READ });
      expect(JSON.stringify(t.run.mock.calls[1]![1])).toContain(IMAGE);
    });

    it('AI chính lỗi hoặc trả lời sai dạng → hỏi AI dự phòng ngay', async () => {
      for (const bad of [() => { throw new Error('x'); }, async () => reply('không rõ')]) {
        const t = await start();
        t.run.mockImplementation(async (model) => (model.includes('gemma') ? bad() : reply(GOOD)));
        expect((await t.read()).body.amount).toBe(85_000);
      }
    });

    it('AI chính chậm hơn 6 giây nhưng vẫn xong trước → lấy của AI chính', async () => {
      const t = await start();
      t.run.mockImplementation(async (model) => {
        if (!model.includes('gemma')) return never();
        await new Promise((r) => { setTimeout(r, 8_000); });
        return reply(GOOD);
      });
      expect((await readAfter(t, 8_100)).state).toBe('ready');
    });

    it('cả hai hỏng → nêu lý do từng AI, không kèm nguyên văn lỗi', async () => {
      const t = await start();
      t.run.mockImplementation(async (model) => {
        if (model.includes('gemma')) return never();
        throw new Error('3040: Capacity temporarily exceeded for NGUYEN VAN A');
      });
      expect(await readAfter(t, 30_100)).toMatchObject({ state: 'stuck', error: 'AI chưa đọc được ảnh này (quá giờ, lỗi 3040).' });
      expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('NGUYEN VAN A');
    });
  });

  it.each([
    ['3040: Capacity temporarily exceeded', 'lỗi 3040'], ['AiError: 5028: gone', 'lỗi 5028'],
    ['InferenceUpstreamError: error code: 5007', 'lỗi 5007'], ['bad input: 9704 5678', 'lỗi lạ'],
  ])('lý do của "%s" → %s', (message, reason) => expect(failureReason(new Error(message))).toBe(reason));

  it('quá 40 ảnh một ngày thì thôi hỏi AI; tờ thứ 41 vẫn nằm chờ, hôm sau AI tự đọc tiếp', async () => {
    const { read, run, list, cron } = await start();
    for (let i = 0; i < 40; i++) expect((await read()).state).toBe('ready');
    const { id, state } = await read();
    expect(state).toBe('stuck');
    await cron();
    expect(run).toHaveBeenCalledTimes(40);
    vi.setSystemTime(NOW + DAY);
    await cron();
    expect((await list()).find((s) => s.id === id)!.state).toBe('ready');
  });

  describe('tờ chờ xác nhận', () => {
    it('xác nhận → đúng một dòng trong Excel, tờ và ảnh biến mất; bấm lại thì không thêm dòng', async () => {
      const { read, post, list, state, sqlite, call, cookie } = await start();
      const { id } = await read();
      expect(await (await call(`/web/api/slip-image?id=${id}`, { cookie })).json()).toEqual({ image: IMAGE });
      expect((await post('slip-save', { id })).status).toBe(200);
      expect(state.rows.filter((x) => x[0])).toHaveLength(1);
      expect(state.rows[0]).toEqual(expect.arrayContaining(['ăn trưa', 85_000]));
      expect(await list()).toEqual([]);
      expect(sqlite.prepare('SELECT * FROM web_slip').all()).toEqual([]);
      expect((await post('slip-save', { id })).status).toBe(404);
      expect(state.rows.filter((x) => x[0])).toHaveLength(1);
    });

    it('hai máy xác nhận cùng lúc → một dòng', async () => {
      const { read, post, state } = await start();
      const { id } = await read();
      await Promise.all([1, 2, 3].map(() => post('slip-save', { id })));
      expect(state.rows.filter((x) => x[0])).toHaveLength(1);
    });

    it('sửa ô nào nhớ ô đó tới hôm sau; đổi sang nhóm không trả sau thì bỏ thẻ; ghi theo bản đã sửa', async () => {
      const { read, post, list, state } = await start({ ...GOOD, source: 'zlp', date: null });
      const { id } = await read();
      expect((await post('slip-edit', { id, amount: '1tr2' })).body).toMatchObject({ amount: 1_200_000, description: 'ăn trưa', unsure: ['date'] });
      expect((await post('slip-edit', { id, description: 'lương', category: 'income', date: '2026-08-09' })).body)
        .toEqual({ amount: 1_200_000, description: 'lương', category: 'income', source: null, date: '2026-08-09', unsure: [], fixed: true, twin: null });
      vi.setSystemTime(NOW + DAY);
      expect((await list())[0]!.entry).toMatchObject({ amount: 1_200_000, description: 'lương' });
      expect(state.rows).toEqual([]);
      await post('slip-save', { id });
      expect(state.rows[0]).toEqual(expect.arrayContaining(['lương', 1_200_000]));
    });

    it('sửa sai: số mập mờ thì hỏi lại, công thức hay ngày lạ thì từ chối; tờ giữ bản cũ', async () => {
      const { read, post, list } = await start();
      const { id } = await read();
      expect(await post('slip-edit', { id, amount: '1500' })).toMatchObject({ status: 422, body: { choices: [1500, 1_500_000] } });
      for (const bad of [{ description: '=1+1' }, { description: '' }, { date: '2026-02-30' }, { category: 'x' }, { source: 'x' }, { amount: 'abc' }, { amount: -5 }]) {
        expect((await post('slip-edit', { id, ...bad })).status).toBe(422);
      }
      expect((await list())[0]!.entry).toMatchObject(READ);
    });

    it('thiếu số tiền → chưa ghi; nhập tay lúc AI hỏng thì ghi được', async () => {
      const { read, post, state } = await start(new Error('x'));
      const { id } = await read();
      expect((await post('slip-save', { id })).status).toBe(422);
      await post('slip-edit', { id, amount: '40', description: 'phở', category: 'eat_out' });
      expect((await post('slip-save', { id })).status).toBe(200);
      expect(state.rows.filter((x) => x[0])).toHaveLength(1);
    });

    it('chưa đăng nhập → 401; trang khác → 403; tài khoản khác không thấy, không đụng được vào tờ', async () => {
      const t = await start();
      const { id } = await t.read();
      const other = await t.signIn(OTHER);
      for (const p of ['slips', `slip-image?id=${id}`]) expect((await t.call(`/web/api/${p}`)).status).toBe(401);
      expect((await t.call(`/web/api/slip-image?id=${id}`, { cookie: other })).status).toBe(404);
      expect(await (await t.call('/web/api/slips', { cookie: other })).json()).toEqual([]);
      for (const p of ['slip-save', 'slip-edit', 'slip-drop', 'slip-read']) {
        expect((await t.call(`/web/api/${p}`, { body: { id } })).status).toBe(401);
        expect((await t.call(`/web/api/${p}`, { cookie: t.cookie, body: { id }, headers: { origin: 'https://evil.example' } })).status).toBe(403);
        await t.post(p, { id, amount: 1 }, other);
      }
      expect(await t.list()).toMatchObject([{ id, entry: { amount: 85_000 } }]);
      expect(t.state.rows).toEqual([]);
    });

    it('gửi lại cùng một ảnh sau khi rớt mạng → một tờ, AI đọc một lần; xoá thì mất hẳn', async () => {
      const { post, list, run, state } = await start();
      const body = { id: crypto.randomUUID(), image: IMAGE, thumb: IMAGE };
      await post('slip', body);
      await post('slip', body);
      expect(await list()).toHaveLength(1);
      expect(run).toHaveBeenCalledTimes(1);
      await post('slip-drop', { id: body.id });
      expect(await list()).toEqual([]);
      expect(state.rows).toEqual([]);
    });

    it('AI hỏng tạm thời → tự đọc lại vài lần rồi thôi; bấm Đọc lại thì đọc nữa', async () => {
      const { read, list, run, post, cron } = await start(new Error('x'));
      const { id } = await read();
      for (let i = 1; i <= 20; i++) { vi.setSystemTime(NOW + i * 60_000); await cron(); }
      expect(run).toHaveBeenCalledTimes(6); // 3 lần, mỗi lần hai AI
      expect((await list())[0]!.state).toBe('stuck');
      run.mockResolvedValue({ choices: [{ message: { content: JSON.stringify(GOOD) } }] });
      await post('slip-read', { id });
      expect((await list())[0]).toMatchObject({ state: 'ready', entry: { amount: 85_000 } });
    });

    it('người dùng nhập trong lúc AI đang đọc → giữ của người dùng', async () => {
      const t = await start();
      t.run.mockImplementation(async () => {
        const [s] = await t.list();
        await t.post('slip-edit', { id: s!.id, amount: '99k' });
        return { choices: [{ message: { content: JSON.stringify(GOOD) } }] };
      });
      expect((await t.read()).body.amount).toBe(99_000);
    });

    it('quá 30 ngày chưa xem → bỏ ảnh, tờ vẫn còn; quá 100 tờ thì không nhận thêm', async () => {
      const { read, list, sqlite, cron, post } = await start();
      const { id } = await read();
      vi.setSystemTime(NOW + 31 * DAY);
      await cron();
      expect(sqlite.prepare('SELECT image, thumb FROM web_slip').get()).toEqual({ image: null, thumb: null });
      expect(sqlite.prepare('SELECT id, entry FROM web_slip').get()).toMatchObject({ id, entry: expect.stringContaining('85000') });
      const add = sqlite.prepare("INSERT INTO web_slip (id, chat_id, created_at) VALUES (?, 111, 0)");
      for (let i = 0; i < 99; i++) add.run(`x${i}`);
      vi.setSystemTime(NOW);
      expect((await post('slip', { id: crypto.randomUUID(), image: IMAGE, thumb: IMAGE })).status).toBe(422);
      expect(await list('?brief')).toHaveLength(100);
    });
  });

  it.each([
    ['85.000đ', 85_000], ['85,000 VND', 85_000], ['-1.250.000 ₫', 1_250_000], ['1,250,000.00 VND', 1_250_000],
    ['VND 85.000', 85_000], ['500đ', 500], [85000, 85_000],
    ['85.5', null], ['1.25.000', null], ['85.000 + 5.000', null], ['0đ', null], ['', null], [null, null],
  ])('số tiền %s → %s', (raw, amount) => expect(readAmount(raw)).toBe(amount));

  it('chia sẻ mà sw.js chưa chạy → về trang kèm lời báo, máy chủ không giữ ảnh', async () => {
    const { env } = setup();
    const { share_target: target } = JSON.parse(MANIFEST);
    const form = new FormData();
    form.append(target.params.files[0].name, new Blob(['x'], { type: 'image/png' }), 'a.png');
    const r = await worker.fetch(new Request(ORIGIN + target.action, { method: 'POST', body: form }), env);
    expect(r.status).toBe(303);
    expect(r.headers.get('location')).toBe('/web#anh-loi');
  });
});

describe('mã chạy trong trình duyệt', () => {
  /** sw.js chạy với trình duyệt giả: `cached` là những gì nằm trong Cache, `net` là những gì đi ra mạng. */
  function runSw() {
    const on: Record<string, (e: unknown) => void> = {};
    const cached = new Map<string, string[]>();
    const net: string[] = [];
    const caches = {
      open: async (name: string) => ({ addAll: async (urls: string[]) => { cached.set(name, urls); } }),
      keys: async () => [...cached.keys()],
      delete: async (name: string) => cached.delete(name),
      match: async (req: string | { url: string }) => {
        const url = typeof req === 'string' ? req : req.url.replace(ORIGIN, '');
        return [...cached.values()].flat().includes(url) ? `máy:${url}` : undefined;
      },
    };
    new Function('addEventListener', 'skipWaiting', 'clients', 'caches', 'location', 'fetch', 'Response', 'setTimeout', SW_JS)(
      (type: string, f: (e: unknown) => void) => { on[type] = f; }, () => {}, { claim: async () => {} }, caches,
      { origin: ORIGIN }, async (r: { url: string }) => { net.push(r.url); return `mạng:${r.url.replace(ORIGIN, '')}`; },
      { redirect: (to: string) => `chuyển:${to}` }, () => 0,
    );
    const fire = async (type: string, more = {}) => {
      let wait: unknown;
      on[type]!({ waitUntil: (p: unknown) => { wait = p; }, ...more });
      await wait;
    };
    const go = async (path: string, more = {}) => {
      let answer: unknown = 'thẳng ra mạng';
      on.fetch!({ request: { method: 'GET', mode: 'cors', url: ORIGIN + path, ...more }, respondWith: (p: unknown) => { answer = p; }, waitUntil: () => {} });
      return await answer;
    };
    const share = (files: unknown[]) => {
      const form = new FormData();
      for (const f of files) form.append('anh', f as Blob);
      return go('/web/chia-se', { method: 'POST', mode: 'navigate', formData: async () => form });
    };
    return { fire, go, share, cached, net };
  }
  const PHOTO = new File(['x'], 'a.png', { type: 'image/png' });

  it('sw.js: chỉ giữ khung trang trên máy, không giữ ảnh hay số liệu', async () => {
    const sw = runSw();
    await sw.fire('install');
    await sw.share([PHOTO]);
    const kept = [...sw.cached.values()].flat();
    expect(kept.map((u) => u.split('?')[0])).toEqual(['/web', '/web/app.js', '/web/style.css']);
    // Khung trỏ đúng tới bản mã đang giữ, và máy chủ trả được đúng địa chỉ đó.
    for (const u of kept.slice(1)) {
      expect(SHELL_HTML).toContain(`"${u}"`);
      expect((await setup().call(u)).status).toBe(200);
    }
    expect(SW_JS).not.toMatch(/indexedDB|\.put\(/);
    for (const p of ['/web/api/slips', '/web/api/lock', '/web/sw.js']) expect(await sw.go(p)).toBe('thẳng ra mạng');
  });

  it('sw.js: vừa chia sẻ ảnh thì trang mở từ máy, mở bình thường thì lấy bản mới từ mạng', async () => {
    const sw = runSw();
    await sw.fire('install');
    const open = () => sw.go('/web', { mode: 'navigate' });
    expect(await open()).toBe('thẳng ra mạng');
    expect(await sw.share([PHOTO])).toBe('chuyển:/web#chia-se');
    expect(await open()).toBe('máy:/web');
    expect(sw.net).toEqual([]);
    expect(await sw.share([])).toBe('chuyển:/web#anh-loi');
    expect(await open()).toBe('thẳng ra mạng');
    // Trang của bản khác không bao giờ nhận nhầm mã của bản này.
    expect(await sw.go('/web/app.js?v=khac')).toBe('mạng:/web/app.js?v=khac');
  });

  it('sw.js: đổi bản thì dọn các bản cũ, chừa bản liền trước', async () => {
    const sw = runSw();
    sw.cached.set('khung-1', []).set('khung-2', []);
    await sw.fire('install');
    await sw.fire('activate');
    expect([...sw.cached.keys()]).toEqual(['khung-2', expect.stringMatching(/^khung-[0-9a-z]{5,}$/)]);
  });

  it('đúng cú pháp, không có đường chèn HTML, không lưu gì trên máy', () => {
    expect(() => new Function(CLIENT_JS)).not.toThrow();
    expect(CLIENT_JS).not.toMatch(/innerHTML|outerHTML|insertAdjacent|document\.write|eval\(|sessionStorage/);
    // Chỉ được nhớ cách xem tab Ảnh, lựa chọn ẩn số đã chi hay tiền vào, và ẩn cột tháng này, không nhớ số liệu.
    expect([...CLIENT_JS.matchAll(/localStorage\.\w+\([^)]*\)/g)].map((m) => m[0])).toEqual([
      "localStorage.getItem(VIEW)", "localStorage.setItem(VIEW, 'ngay')", "localStorage.removeItem(VIEW)",
      "localStorage.getItem(key)", "localStorage.setItem(key, '1')", "localStorage.removeItem(key)",
      "localStorage.getItem(FOLD)", "localStorage.setItem(FOLD, '1')", "localStorage.removeItem(FOLD)"]);
    expect(CLIENT_JS.match(/localStorage[.[]/g)).toHaveLength(9);
  });

  it('màu app đã cài trùng nền trang, để bàn phím trượt lên không lộ mảng màu khác', () => {
    const { background_color: back, theme_color: bar } = JSON.parse(MANIFEST);
    expect([back, bar]).toEqual(Array(2).fill(STYLE_CSS.match(/--bg:(#\w+)/)![1]));
  });

  it('khung trang không có script, style hay sự kiện viết thẳng (CSP sẽ chặn)', () => {
    expect(HTML).not.toMatch(/<style|\sstyle=|\son\w+=|<script>/);
    for (const [, id] of CLIENT_JS.matchAll(/\$\('([\w-]+)'\)/g)) expect(HTML).toContain(`id="${id}"`);
  });
});

const b64 = (b: Uint8Array | ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const utf8 = (v: string) => new TextEncoder().encode(v);
const sha = async (b: Uint8Array) => new Uint8Array(await crypto.subtle.digest('SHA-256', b as Uint8Array<ArrayBuffer>));
/** Hai số 32 byte → DER, như máy thật gửi. */
const der = (raw: Uint8Array) => {
  const int = (n: Uint8Array) => {
    let v = [...n];
    while (v.length > 1 && v[0] === 0) v = v.slice(1);
    if (v[0]! & 0x80) v = [0, ...v];
    return [2, v.length, ...v];
  };
  const body = [...int(raw.subarray(0, 32)), ...int(raw.subarray(32))];
  return new Uint8Array([0x30, body.length, ...body]);
};

type Bend = { origin?: string; host?: string; flags?: number; type?: string; challenge?: string; count?: number };
/** Một máy có đầu đọc vân tay. `Bend` làm sai từng phần để thử máy chủ. */
async function phone(alg: -7 | -257 = -7) {
  const algo = alg === -7 ? { name: 'ECDSA', namedCurve: 'P-256' }
    : { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) };
  const pair = await crypto.subtle.generateKey(algo, true, ['sign', 'verify']) as CryptoKeyPair;
  const raw = crypto.getRandomValues(new Uint8Array(32));
  const id = b64(raw);
  let count = 0;
  const parts = async (type: string, challenge: string, flags: number, o: Bend) => {
    const head = new Uint8Array(37);
    head.set(await sha(utf8(o.host ?? new URL(ORIGIN).hostname)));
    head[32] = o.flags ?? flags;
    new DataView(head.buffer).setUint32(33, o.count ?? ++count);
    return { head, client: utf8(JSON.stringify({ type: o.type ?? type, challenge: o.challenge ?? challenge, origin: o.origin ?? ORIGIN, crossOrigin: false })) };
  };
  return {
    id,
    async create(challenge: string, o: Bend = {}) {
      const { head, client } = await parts('webauthn.create', challenge, 0x45, o);
      const auth = new Uint8Array([...head, ...new Uint8Array(16), 0, 32, ...raw]);
      const key = b64(await crypto.subtle.exportKey('spki', pair.publicKey) as ArrayBuffer);
      return { id, key, alg, auth: b64(auth), client: b64(client), transports: ['internal', 'lạ'] };
    },
    async get(challenge: string, o: Bend = {}) {
      const { head, client } = await parts('webauthn.get', challenge, 0x05, o);
      const signed = new Uint8Array([...head, ...await sha(client)]);
      const sig = new Uint8Array(await crypto.subtle.sign(alg === -7 ? { name: 'ECDSA', hash: 'SHA-256' } : algo, pair.privateKey, signed));
      return { id, auth: b64(head), client: b64(client), signature: b64(alg === -7 ? der(sig) : sig) };
    },
  };
}

describe('khoá vân tay', () => {
  const MIN = 60_000;
  const locked = (o: Parameters<typeof setup>[0] = {}) => {
    const t = setup({ lock: true, ...o });
    const post = (path: string, cookie: string, body: unknown = {}) => t.call(`/web/api/${path}`, { cookie, body });
    const status = async (cookie: string) => (await t.call('/web/api/frequent', { cookie })).status;
    const state = async (cookie: string) => (await t.call('/web/api/lock', { cookie })).json();
    const start = async (cookie: string) => (await post('key-start', cookie)).json() as Promise<{ challenge: string; ask: { id: string; transports: string[] }[]; all: unknown[] }>;
    const install = async (cookie: string, p: Awaited<ReturnType<typeof phone>>, o: Bend = {}) =>
      post('key-add', cookie, await p.create((await start(cookie)).challenge, o));
    const unlock = async (cookie: string, p: Awaited<ReturnType<typeof phone>>, o: Bend = {}) =>
      post('unlock', cookie, await p.get((await start(cookie)).challenge, o));
    return { ...t, post, status, lockOf: state, start, install, unlock };
  };

  it.each([-7, -257] as const)('cài rồi quét là mở, khoá lại khi hết giờ (thuật toán %s), kể cả D1 chưa chạy migration', async (alg) => {
    const t = locked({ migrated: false });
    const cookie = await t.signIn();
    expect(await t.status(cookie)).toBe(200);
    const p = await phone(alg);
    expect((await t.install(cookie, p)).status).toBe(200);
    expect(t.state.replies.at(-1)!.text).toContain('Vừa cài vân tay');
    expect(t.state.replies.at(-1)!.markup).toContain('web:out');
    vi.setSystemTime(NOW + 6 * MIN);
    expect(await t.status(cookie)).toBe(423);
    // Đề bài kèm sẵn trong câu trả lời: quét luôn được, không phải hỏi thêm.
    const { start, ...rest } = await t.lockOf(cookie) as { start: { challenge: string } };
    expect(rest).toEqual({ open: false, minutes: 5, mine: true, any: true, add: true, free: [] });
    expect((await t.post('unlock', cookie, await p.get(start.challenge))).status).toBe(200);
    vi.setSystemTime(NOW + 12 * MIN);
    expect((await t.start(cookie)).ask).toEqual([{ id: p.id, transports: ['internal'] }]);
    expect((await t.unlock(cookie, p)).status).toBe(200);
    expect(await t.status(cookie)).toBe(200);
  });

  it('đang khoá: mọi việc bị chặn, trừ gửi ảnh vào hàng chờ; ảnh gửi rồi cũng không xem lại được', async () => {
    const t = locked();
    const cookie = await t.signIn();
    vi.setSystemTime(NOW + 6 * MIN);
    vi.mocked(fetch).mockClear();
    for (const p of ['frequent', 'month', 'due', 'history', 'slips', 'slip-image?id=x', 'top-categories']) {
      const r = await t.call(`/web/api/${p}`, { cookie });
      expect([p, r.status, await r.json()]).toEqual([p, 423, { error: 'Trang đang khoá.' }]);
    }
    for (const p of ['entry', 'order', 'quick', 'quick-hide', 'history-back', 'unposted', 'owe', 'owe-paid', 'flush', 'slip-read', 'slip-edit', 'slip-drop', 'slip-save', 'logout', 'stay', 'lock-set', 'key-add', 'due-set']) {
      expect([p, (await t.post(p, cookie, entry())).status]).toEqual([p, 423]);
    }
    expect(fetch).not.toHaveBeenCalled();
    const image = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==';
    const r = await t.post('slip', cookie, { id: crypto.randomUUID(), image, thumb: image });
    expect([r.status, await r.json()]).toEqual([200, { status: 'saved' }]);
    expect((await t.call('/web/api/slips', { cookie })).status).toBe(423);
  });

  it('còn dùng thì không khoá; rời trang thì khoá sau đúng số phút đã đặt', async () => {
    const t = locked();
    const cookie = await t.signIn();
    for (let m = 1; m <= 20; m++) {
      vi.setSystemTime(NOW + m * MIN);
      expect((await t.post('stay', cookie)).status).toBe(200);
    }
    await t.post('stay', cookie, { left: true });
    vi.setSystemTime(NOW + 25 * MIN - 1);
    expect(await t.status(cookie)).toBe(200);
    vi.setSystemTime(NOW + 25 * MIN);
    expect(await t.status(cookie)).toBe(423);
    // Đã khoá thì báo "còn dùng" cũng không mở lại được.
    expect((await t.post('stay', cookie)).status).toBe(423);
  });

  it('đặt 0 phút: rời trang là khoá ngay', async () => {
    const t = locked();
    const cookie = await t.signIn();
    expect((await t.post('lock-set', cookie, { minutes: 0 })).status).toBe(200);
    expect(await t.status(cookie)).toBe(200);
    await t.post('stay', cookie, { left: true });
    expect(await t.status(cookie)).toBe(423);
  });

  it('tắt hay nới dài phải quét vân tay; rút ngắn thì không; áp dụng cho mọi máy của tài khoản đó', async () => {
    const t = locked();
    const a = await t.signIn();
    const b = await t.signIn();
    const other = await t.signIn(OTHER);
    const p = await phone();
    await t.install(a, p);
    for (const minutes of [null, 60]) expect((await t.post('lock-set', a, { minutes })).status).toBe(403);
    expect((await t.post('lock-set', a, { minutes: 2 })).status).toBe(200);
    expect(await t.lockOf(b)).toMatchObject({ minutes: 2 });
    expect(await t.lockOf(other)).toMatchObject({ minutes: 5, any: false });
    const proof = async () => p.get((await t.start(a)).challenge);
    expect((await t.post('lock-set', a, { minutes: null, ...await proof() })).status).toBe(200);
    vi.setSystemTime(NOW + DAY);
    expect([await t.status(a), await t.status(b), await t.status(other)]).toEqual([200, 200, 423]);
    expect((await t.post('lock-set', a, { minutes: 3 })).status).toBe(200);
    expect([await t.status(a), await t.status(b)]).toEqual([200, 423]);
  });

  it('bỏ khoá trang nào thì đang khoá chỉ làm được việc của trang đó; bỏ thì phải quét, khoá lại thì không', async () => {
    const t = locked();
    const a = await t.signIn();
    const b = await t.signIn();
    const other = await t.signIn(OTHER);
    const p = await phone();
    await t.install(a, p);
    const proof = async () => p.get((await t.start(a)).challenge);
    expect((await t.post('lock-set', a, { minutes: 5, free: ['anh'] })).status).toBe(403);
    expect((await t.post('lock-set', a, { minutes: 5, free: ['anh'], ...await proof() })).status).toBe(200);
    vi.setSystemTime(NOW + 6 * MIN);
    expect(await t.lockOf(b)).toMatchObject({ open: false, free: ['anh'] });
    const status = async (path: string, cookie: string) => (await t.call(`/web/api/${path}`, { cookie })).status;
    expect([await status('slips', b), await status('frequent', b), await status('slips', other)]).toEqual([200, 423, 423]);
    // Đang khoá thì không tự đổi được cài đặt, kể cả siết lại.
    expect((await t.post('lock-set', b, { minutes: 5, free: ['anh', 'thang'] })).status).toBe(423);
    expect((await t.unlock(a, p)).status).toBe(200);
    // Trang mở từ bản cũ không gửi mục này: giữ nguyên.
    expect((await t.post('lock-set', a, { minutes: 4 })).status).toBe(200);
    expect(await t.lockOf(a)).toMatchObject({ minutes: 4, free: ['anh'] });
    expect((await t.post('lock-set', a, { minutes: 4, free: [] })).status).toBe(200);
    expect(await status('slips', b)).toBe(423);
  });

  it('tờ nghi trùng: chỉ bỏ khoá tab Ảnh thì không lộ nội dung khoản đã ghi; mở khoá rồi thì thấy', async () => {
    const t = locked();
    const cookie = await t.signIn();
    const p = await phone();
    await t.install(cookie, p);
    const proof = async () => p.get((await t.start(cookie)).challenge);
    book(t.sqlite, 'food', 'khoản kín', { amount: 85_000 });
    t.sqlite.prepare("INSERT INTO web_slip (id, chat_id, created_at, entry) VALUES (?, 111, ?, ?)").run(
      crypto.randomUUID(), NOW, JSON.stringify({ amount: 85_000, description: 'x', date: '2026-08-10', category: 'other', source: null, unsure: [] }));
    expect(await (await t.call('/web/api/slips', { cookie })).text()).toContain('khoản kín');
    await t.post('lock-set', cookie, { minutes: 5, free: ['anh'], ...await proof() });
    await t.post('lock-now', cookie);
    const [slip] = await (await t.call('/web/api/slips', { cookie })).json<{ id: string; twin: unknown }[]>();
    expect(slip!.twin).toEqual({ id: expect.any(String) });
    for (const [path, body] of [['slip-edit', { category: 'food' }], ['slip-save', { twin: null }]] as const) {
      const r = await t.call(`/web/api/${path}`, { cookie, body: { id: slip!.id, ...body } });
      expect(await r.text()).not.toContain('khoản kín');
    }
    // Lệch một ngày mà đúng mô tả: lúc mở khoá thì nhắc, lúc khoá thì im, nếu không sẽ dò được mô tả.
    t.sqlite.prepare("INSERT INTO web_slip (id, chat_id, created_at, entry) VALUES ('ke', 111, ?, ?)").run(
      NOW + 1, JSON.stringify({ amount: 85_000, description: 'Khoản kín', date: '2026-08-11', category: 'other', source: null, unsure: [] }));
    const twinOfKe = async () => (await (await t.call('/web/api/slips', { cookie })).json<{ id: string; twin: unknown }[]>()).find((s) => s.id === 'ke')!.twin;
    expect(await twinOfKe()).toBeNull();
    await t.unlock(cookie, p);
    expect(await twinOfKe()).toMatchObject({ description: 'khoản kín' });
  });

  it('con mắt hiện số: phải đúng vân tay, mỗi đề bài một lần, và không mở khoá trang nào', async () => {
    const t = locked();
    const cookie = await t.signIn();
    const p = await phone();
    await t.install(cookie, p);
    const finger = async (who: typeof p) => t.post('finger', cookie, await who.get((await t.start(cookie)).challenge));
    expect((await t.post('finger', cookie)).status).toBe(403);
    expect((await finger(await phone())).status).toBe(403);
    const used = await p.get((await t.start(cookie)).challenge);
    expect((await t.post('finger', cookie, used)).status).toBe(200);
    expect((await t.post('finger', cookie, used)).status).toBe(403);
    await t.post('lock-set', cookie, { minutes: 5, free: ['thang'], ...await p.get((await t.start(cookie)).challenge) });
    await t.post('lock-now', cookie);
    expect((await finger(p)).status).toBe(200);
    expect(await t.status(cookie)).toBe(423);
  });

  it('đang khoá: từng việc của máy chủ chỉ mở cho đúng trang cần nó', async () => {
    const all = [...readFileSync('src/web/server.ts', 'utf8').matchAll(/case '((?:GET|POST) [a-z-]+)'/g)].map((m) => m[1]!);
    expect(all.length).toBeGreaterThan(25);
    const always = ['GET lock', 'POST key-start', 'POST unlock', 'POST slip'];
    const pages: Record<string, string[]> = {
      ghi: ['GET frequent', 'GET top-categories', 'POST order', 'POST quick', 'POST quick-hide', 'POST entry', 'POST flush'],
      anh: ['GET slips', 'GET slip-image', 'GET top-categories', 'POST slip-read', 'POST slip-edit', 'POST slip-drop', 'POST slip-save', 'POST flush'],
      thang: ['GET month', 'GET said', 'GET history', 'GET due', 'POST history-back', 'POST unposted', 'POST owe', 'POST owe-paid', 'POST finger', 'POST logout'],
    };
    for (const [page, may] of Object.entries({ '': [], ...pages })) {
      const open: string[] = [];
      for (const route of all) {
        const t = locked();
        const cookie = await t.signIn();
        expect((await t.post('lock-set', cookie, { minutes: 5, free: page ? [page] : [] })).status).toBe(200);
        await t.post('lock-now', cookie);
        const [method, path] = route.split(' ');
        const res = method === 'GET' ? await t.call(`/web/api/${path}`, { cookie }) : await t.post(path!, cookie);
        if (res.status !== 423) open.push(route);
      }
      expect(open.sort()).toEqual([...always, ...may].sort());
    }
  });

  it.each([['cai-dat'], 'anh', [['anh']], ['anh', 1], null].map((free) => [free]))('trang lạ %j → 422', async (free) => {
    const t = locked();
    expect((await t.post('lock-set', await t.signIn(), { minutes: 5, free })).status).toBe(422);
  });

  it.each([-1, 1441, 1.5, '5', undefined, {}, true])('số phút lạ %s → 422', async (minutes) => {
    const t = locked();
    expect((await t.post('lock-set', await t.signIn(), { minutes })).status).toBe(422);
  });

  it('vân tay sai kiểu gì cũng không mở', async () => {
    const t = locked();
    const cookie = await t.signIn();
    const other = await t.signIn(OTHER);
    const p = await phone();
    const theirs = await phone();
    await t.install(cookie, p);
    await t.install(other, theirs);
    vi.setSystemTime(NOW + 6 * MIN);
    const bends: Bend[] = [
      { origin: 'https://khac.example.workers.dev' }, { host: 'khac.example.workers.dev' }, { type: 'webauthn.create' },
      { flags: 0x01 }, { flags: 0x04 }, { challenge: 'A'.repeat(43) }, { count: 1 }, { count: 0 },
    ];
    for (const o of bends) expect([o, (await t.unlock(cookie, p, o)).status]).toEqual([o, 403]);
    // Máy của tài khoản khác, máy chưa cài, chữ ký của máy khác dưới tên máy này.
    expect((await t.unlock(cookie, theirs)).status).toBe(403);
    expect((await t.unlock(cookie, await phone())).status).toBe(403);
    const fake = await theirs.get((await t.start(cookie)).challenge);
    expect((await t.post('unlock', cookie, { ...fake, id: p.id })).status).toBe(403);
    for (const body of [{}, { id: p.id }, { ...fake, signature: 'AAAA' }, { ...fake, client: b64(utf8('null')) }, { ...fake, auth: 'A' }]) {
      expect((await t.post('unlock', cookie, body)).status).toBe(403);
    }
    expect(await t.status(cookie)).toBe(423);
    expect((await t.unlock(cookie, p, { count: 50 })).status).toBe(200);
  });

  it('đề bài: dùng một lần, chỉ cho đúng phiên, hết hạn sau 5 phút', async () => {
    const t = locked();
    const cookie = await t.signIn();
    const p = await phone();
    await t.install(cookie, p);
    const second = await t.signIn();
    vi.setSystemTime(NOW + 6 * MIN);
    const once = await p.get((await t.start(cookie)).challenge);
    expect((await t.post('unlock', second, once)).status).toBe(403);
    expect((await t.post('unlock', cookie, once)).status).toBe(200);
    expect((await t.post('unlock', cookie, once)).status).toBe(403);
    const { challenge } = await t.start(cookie);
    vi.setSystemTime(NOW + 11 * MIN);
    expect((await t.post('unlock', cookie, await p.get(challenge))).status).toBe(403);
  });

  it('cài vân tay: từ chối bản sai; không báo được qua Telegram thì không lưu', async () => {
    const t = locked();
    const cookie = await t.signIn();
    const p = await phone();
    for (const o of [{ flags: 0x41 }, { flags: 0x05 }, { origin: 'https://x.dev' }, { host: 'x.dev' }, { type: 'webauthn.get' }]) {
      expect((await t.install(cookie, p, o)).status).toBe(400);
    }
    const good = await p.create((await t.start(cookie)).challenge);
    expect((await t.post('key-add', cookie, { ...good, id: b64(new Uint8Array(32)) })).status).toBe(400);
    t.state.telegramDown = true;
    expect((await t.install(cookie, p)).status).toBe(503);
    expect(t.sqlite.prepare('SELECT * FROM web_passkey').all()).toEqual([]);
  });

  it('mở bằng mã khi đang khoá: vào được, phiên cũ của máy này mất', async () => {
    const t = locked();
    const old = await t.signIn();
    vi.setSystemTime(NOW + 6 * MIN);
    const r = await t.call('/web/api/login', { cookie: old, body: { code: await t.newCode() } });
    expect(await t.status(t.cookieOf(r))).toBe(200);
    expect(await t.status(old)).toBe(401);
  });

  it('đã có máy cài vân tay: trang mở sẵn ở máy khác không cài thêm được, phải vừa nhập mã', async () => {
    const t = locked();
    const pc = await t.signIn();
    await t.install(await t.signIn(), await phone());
    vi.setSystemTime(NOW + 5 * MIN);
    await t.post('stay', pc);
    vi.setSystemTime(NOW + 10 * MIN);
    expect(await t.lockOf(pc)).toMatchObject({ open: true, any: true, add: false });
    expect((await t.install(pc, await phone())).status).toBe(400);
    expect((await t.install(await t.signIn(), await phone())).status).toBe(200);
  });

  it('Worker vừa thức dậy: tạo bảng và đọc phiên trong một lượt đi về D1', async () => {
    const t = locked({ migrated: false });
    const batch = vi.spyOn(t.env.DB, 'batch');
    const prepare = vi.spyOn(t.env.DB, 'prepare');
    expect((await t.call('/web/api/lock', { cookie: `__Host-phien=${'A'.repeat(43)}` })).status).toBe(401);
    expect(batch).toHaveBeenCalledTimes(1);
    expect(prepare.mock.calls.length).toBe((batch.mock.calls[0]![0] as unknown[]).length);
  });

  it('khoá ngay', async () => {
    const t = locked();
    const cookie = await t.signIn();
    await t.post('lock-now', cookie);
    expect(await t.status(cookie)).toBe(423);
  });

  it('phiên có từ trước khi có khoá: khoá, không phải được vào', async () => {
    const t = locked();
    const cookie = await t.signIn();
    t.sqlite.exec('DELETE FROM web_lock');
    expect(await t.status(cookie)).toBe(423);
    expect((await t.start(cookie)).challenge).toHaveLength(43);
    expect(await t.status(cookie)).toBe(423);
  });

  it('đăng xuất tất cả gỡ luôn mọi vân tay', async () => {
    const t = locked();
    await t.install(await t.signIn(), await phone());
    await t.press('web:out');
    for (const table of ['web_passkey', 'web_lock']) expect(t.sqlite.prepare(`SELECT * FROM ${table}`).all()).toEqual([]);
  });

  it('chữ ký DER hỏng → null, không ném lỗi', () => {
    for (const bad of [[], [0x30], [0x30, 0], [0x30, 2, 2, 0], [0x30, 3, 2, 5, 1], [0x30, 6, 2, 1, 1, 2, 9, 1], [0x31, 6, 2, 1, 1, 2, 1, 1]]) {
      expect(rawSignature(new Uint8Array(bad))).toBeNull();
    }
    expect(rawSignature(new Uint8Array([0x30, 6, 2, 1, 1, 2, 1, 1]))).toHaveLength(64);
  });
});
