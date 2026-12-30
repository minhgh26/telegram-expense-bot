import { allowedChatIds, type Env } from '../env';
import { sha256Base64Url } from '../graph/pkce';
import { deviceOf } from '../telegram/web';

/**
 * Đăng nhập trang web bằng mã dùng một lần lấy qua Telegram — xem docs/adr/0003.
 * D1 chỉ giữ SHA-256 của mã và của cookie: đọc trộm được D1 cũng không đăng nhập được.
 */
export const CODE_TTL_MS = 5 * 60_000;
/** Cookie chết sau bấy lâu không dùng, và trễ nhất là sau `SESSION_MAX_MS` dù dùng hằng ngày. */
export const SESSION_IDLE_MS = 7 * 86_400_000;
export const SESSION_MAX_MS = 30 * 86_400_000;
/** `last_seen` ghi thưa để đỡ tốn lượt ghi D1, nên có thể cũ hơn thực tế chừng này. */
/** Rời trang bao nhiêu phút thì khoá, khi người dùng chưa đặt. */
export const DEFAULT_MINUTES = 5;
export const TOUCH_EVERY_MS = 5 * 60_000;
const ENTRY_ID_TTL_MS = 2 * 86_400_000;

/** `__Host-`: trình duyệt chỉ nhận khi có Secure, Path=/ và không có Domain. */
const COOKIE = '__Host-phien';

/** 32 ký tự, bỏ I L O U cho khỏi nhầm. 12 ký tự = 60 bit: không thể dò trong 5 phút. */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const CODE = new RegExp(`^[${ALPHABET}]{12}$`);
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/**
 * Cùng câu lệnh với migrations/0006_web.sql, 0007_web_device.sql, 0008_web_order.sql,
 * 0009_web_quick.sql, 0010_web_photo.sql, 0015_web_slip.sql, 0016_web_lock.sql và
 * 0017_web_lock_free.sql.
 */
const TABLES = [
  `CREATE TABLE IF NOT EXISTS web_code (
     chat_id INTEGER PRIMARY KEY, code_hash TEXT NOT NULL, expires_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS web_session (
     token_hash TEXT PRIMARY KEY, chat_id INTEGER NOT NULL,
     expires_at INTEGER NOT NULL, last_seen INTEGER NOT NULL)`,
  'CREATE TABLE IF NOT EXISTS web_entry (id TEXT PRIMARY KEY, created_at INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS web_device (token_hash TEXT PRIMARY KEY, device TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS web_order (chat_id INTEGER PRIMARY KEY, ids TEXT NOT NULL)',
  `CREATE TABLE IF NOT EXISTS web_quick (
     chat_id INTEGER NOT NULL, id TEXT NOT NULL, entry TEXT, hidden INTEGER NOT NULL,
     PRIMARY KEY (chat_id, id))`,
  'CREATE TABLE IF NOT EXISTS web_photo (day TEXT PRIMARY KEY, n INTEGER NOT NULL)',
  `CREATE TABLE IF NOT EXISTS web_slip (
     id TEXT PRIMARY KEY, chat_id INTEGER NOT NULL, created_at INTEGER NOT NULL,
     image TEXT, thumb TEXT, entry TEXT, error TEXT,
     tries INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS web_lock (
     token_hash TEXT PRIMARY KEY, open_until INTEGER NOT NULL,
     challenge TEXT, challenge_until INTEGER, passkey TEXT)`,
  `CREATE TABLE IF NOT EXISTS web_passkey (
     id TEXT PRIMARY KEY, chat_id INTEGER NOT NULL, public_key TEXT NOT NULL, alg INTEGER NOT NULL,
     counter INTEGER NOT NULL, transports TEXT NOT NULL, device TEXT NOT NULL, created_at INTEGER NOT NULL)`,
  'CREATE TABLE IF NOT EXISTS web_lock_rule (chat_id INTEGER PRIMARY KEY, minutes INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS web_lock_free (chat_id INTEGER NOT NULL, page TEXT NOT NULL, PRIMARY KEY (chat_id, page))',
];

const ready = new WeakSet<D1Database>();

/** Tự tạo bảng thay vì chờ chạy migration: deploy từ cloud không có quyền D1. */
export async function ensureWebTables(db: D1Database): Promise<void> {
  if (ready.has(db)) return;
  await db.batch(TABLES.map((sql) => db.prepare(sql)));
  ready.add(db);
}

/** Đọc một dòng, bảng chưa chắc có thì tạo luôn trong cùng lượt đi về: người dùng đang chờ trang mở. */
async function firstRow<T>(db: D1Database, query: D1PreparedStatement): Promise<T | null> {
  if (ready.has(db)) return query.first<T>();
  const all = await db.batch<T>([...TABLES.map((sql) => db.prepare(sql)), query]);
  ready.add(db);
  return all.at(-1)!.results[0] ?? null;
}

/** Sinh mã mới cho một tài khoản; mã trước đó của tài khoản này mất hiệu lực. */
export async function issueCode(db: D1Database, chatId: number): Promise<string> {
  await ensureWebTables(db);
  // 256 chia hết cho 32 nên lấy dư không làm lệch xác suất.
  const code = Array.from(
    crypto.getRandomValues(new Uint8Array(12)), (b) => ALPHABET[b % 32],
  ).join('');
  await db.prepare(
    `INSERT INTO web_code (chat_id, code_hash, expires_at) VALUES (?, ?, ?)
     ON CONFLICT(chat_id) DO UPDATE SET code_hash = excluded.code_hash,
       expires_at = excluded.expires_at`,
  ).bind(chatId, await sha256Base64Url(code), Date.now() + CODE_TTL_MS).run();
  return code.replace(/(.{4})(?=.)/g, '$1-');
}

/** Đổi mã lấy tài khoản. Xoá và đọc trong MỘT câu lệnh: hai lượt cùng gửi một mã thì chỉ một lượt được. */
export async function redeemCode(env: Env, raw: string): Promise<number | null> {
  const code = raw.toUpperCase().replace(/[\s-]/g, '');
  if (!CODE.test(code)) return null;
  await ensureWebTables(env.DB);
  const r = await env.DB.prepare(
    'DELETE FROM web_code WHERE code_hash = ? AND expires_at > ? RETURNING chat_id',
  ).bind(await sha256Base64Url(code), Date.now()).first<{ chat_id: number }>();
  return r && allowedChatIds(env).includes(String(r.chat_id)) ? r.chat_id : null;
}

/** Mở phiên mới, chưa mở khoá trang (xem lock.ts). `cookie` là header Set-Cookie, `cancel` xoá phiên khi chưa kịp dùng. */
export async function openSession(
  db: D1Database, chatId: number, req: Request,
): Promise<{ cookie: string; hash: string; cancel: () => Promise<unknown> }> {
  const now = Date.now();
  await db.prepare('DELETE FROM web_session WHERE expires_at <= ? OR last_seen <= ?')
    .bind(now, now - SESSION_IDLE_MS).run();
  await db.prepare('DELETE FROM web_device WHERE token_hash NOT IN (SELECT token_hash FROM web_session)').run();
  await db.prepare('DELETE FROM web_lock WHERE token_hash NOT IN (SELECT token_hash FROM web_session)').run();
  await db.prepare('DELETE FROM web_entry WHERE created_at <= ?').bind(now - ENTRY_ID_TTL_MS).run();

  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const token = btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const hash = await sha256Base64Url(token);
  await db.prepare(
    'INSERT INTO web_session (token_hash, chat_id, expires_at, last_seen) VALUES (?, ?, ?, ?)',
  ).bind(hash, chatId, now + SESSION_MAX_MS, now).run();
  await saveDevice(db, hash, deviceOf(req));
  return {
    hash,
    cookie: `${COOKIE}=${token}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${SESSION_MAX_MS / 1000}`,
    cancel: () => db.prepare('DELETE FROM web_session WHERE token_hash = ?').bind(hash).run(),
  };
}

const saveDevice = (db: D1Database, hash: string, device: string) => db.prepare(
  `INSERT INTO web_device (token_hash, device) VALUES (?, ?)
   ON CONFLICT(token_hash) DO UPDATE SET device = excluded.device`,
).bind(hash, device).run();

export const EXPIRED_COOKIE = `${COOKIE}=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0`;

function tokenOf(req: Request): string | null {
  for (const part of (req.headers.get('cookie') ?? '').split(';')) {
    const [name, value = ''] = part.trim().split('=');
    if (name === COOKIE) return TOKEN.test(value) ? value : null;
  }
  return null;
}

export interface Session {
  chatId: number;
  /** SHA-256 của cookie. */
  hash: string;
  /** Lúc đăng nhập bằng mã. */
  since: number;
  /** Không bị khoá: đã quét vân tay hay nhập mã cách đây chưa lâu, hoặc người dùng tắt khoá. */
  open: boolean;
  /** Trang vẫn dùng được khi phiên đang khoá. */
  free: string[];
  /** Rời trang bao nhiêu phút thì khoá; `null` = tắt khoá. */
  minutes: number | null;
  /** Vân tay của máy đang giữ phiên này. */
  key: string | null;
}

export const isId = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{1,1400}$/.test(v);

/** Phiên của yêu cầu này, `null` nếu chưa đăng nhập, hết hạn, hoặc tài khoản không còn được phép. */
export async function findSession(env: Env, req: Request, ctx?: ExecutionContext): Promise<Session | null> {
  const token = tokenOf(req);
  if (!token) return null;
  const now = Date.now();
  const hash = await sha256Base64Url(token);
  const r = await firstRow<{
    chat_id: number; expires_at: number; last_seen: number; device: string | null;
    open_until: number | null; passkey: string | null; minutes: number | null;
    free: string | null;
  }>(env.DB, env.DB.prepare(
    `SELECT s.chat_id, expires_at, last_seen, device, open_until, passkey, minutes,
            (SELECT group_concat(page) FROM web_lock_free f WHERE f.chat_id = s.chat_id) AS free
       FROM web_session s
       LEFT JOIN web_device USING (token_hash) LEFT JOIN web_lock USING (token_hash)
       LEFT JOIN web_lock_rule r ON r.chat_id = s.chat_id
      WHERE token_hash = ? AND expires_at > ? AND last_seen > ?`,
  ).bind(hash, now, now - SESSION_IDLE_MS));
  if (!r || !allowedChatIds(env).includes(String(r.chat_id))) return null;
  const notes: Promise<unknown>[] = [];
  if (now - r.last_seen > TOUCH_EVERY_MS) {
    notes.push(env.DB.prepare('UPDATE web_session SET last_seen = ? WHERE token_hash = ?').bind(now, hash).run());
  }
  // Giữ nơi dùng gần nhất, không phải nơi đăng nhập: cookie bị lấy sang máy khác thì /web ls thấy được.
  const device = deviceOf(req);
  if (device !== r.device) notes.push(saveDevice(env.DB, hash, device));
  // Ghi chép cho /web ls, không ảnh hưởng câu trả lời, nên người dùng khỏi phải chờ.
  if (ctx) ctx.waitUntil(Promise.all(notes).catch((err) => console.error('findSession', err)));
  else await Promise.all(notes);
  const minutes = r.minutes === null ? DEFAULT_MINUTES : r.minutes < 0 ? null : r.minutes;
  return {
    chatId: r.chat_id, hash, since: r.expires_at - SESSION_MAX_MS, minutes,
    open: minutes === null || (r.open_until ?? 0) > now, key: r.passkey,
    free: r.free?.split(',') ?? [],
  };
}

export interface OpenSession {
  /** `null` = phiên mở từ trước khi bot lưu thiết bị và chưa dùng lại. */
  device: string | null;
  since: number;
  lastSeen: number;
}

/** Các phiên còn vào được, của mọi tài khoản được phép, mới dùng nhất trước. */
export async function listSessions(env: Env): Promise<OpenSession[]> {
  await ensureWebTables(env.DB);
  const now = Date.now();
  const { results } = await env.DB.prepare(
    `SELECT chat_id, expires_at, last_seen, device FROM web_session LEFT JOIN web_device USING (token_hash)
      WHERE expires_at > ? AND last_seen > ? ORDER BY last_seen DESC`,
  ).bind(now, now - SESSION_IDLE_MS)
    .all<{ chat_id: number; expires_at: number; last_seen: number; device: string | null }>();
  return results.filter((r) => allowedChatIds(env).includes(String(r.chat_id)))
    .map((r) => ({ device: r.device, since: r.expires_at - SESSION_MAX_MS, lastSeen: r.last_seen }));
}

export async function closeSession(db: D1Database, req: Request): Promise<void> {
  const token = tokenOf(req);
  if (!token) return;
  await db.prepare('DELETE FROM web_session WHERE token_hash = ?')
    .bind(await sha256Base64Url(token)).run();
}

/** Đăng xuất mọi thiết bị của mọi tài khoản, huỷ mã đang chờ và mọi vân tay đã cài: tất cả là của cùng một người. */
export async function closeAllSessions(db: D1Database): Promise<number> {
  await ensureWebTables(db);
  await db.prepare('DELETE FROM web_code').run();
  await db.prepare('DELETE FROM web_device').run();
  await db.prepare('DELETE FROM web_lock').run();
  await db.prepare('DELETE FROM web_passkey').run();
  return (await db.prepare('DELETE FROM web_session').run()).meta.changes;
}
