import { allowedChatIds, type Env } from '../env';
import { sha256Base64Url } from '../graph/pkce';

/**
 * Đăng nhập trang web bằng mã dùng một lần lấy qua Telegram — xem docs/adr/0003.
 * D1 chỉ giữ SHA-256 của mã và của cookie: đọc trộm được D1 cũng không đăng nhập được.
 */
export const CODE_TTL_MS = 5 * 60_000;
/** Cookie chết sau bấy lâu không dùng, và trễ nhất là sau `SESSION_MAX_MS` dù dùng hằng ngày. */
export const SESSION_IDLE_MS = 7 * 86_400_000;
export const SESSION_MAX_MS = 30 * 86_400_000;
const TOUCH_EVERY_MS = 3_600_000;
const ENTRY_ID_TTL_MS = 2 * 86_400_000;

/** `__Host-`: trình duyệt chỉ nhận khi có Secure, Path=/ và không có Domain. */
const COOKIE = '__Host-phien';

/** 32 ký tự, bỏ I L O U cho khỏi nhầm. 12 ký tự = 60 bit: không thể dò trong 5 phút. */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const CODE = new RegExp(`^[${ALPHABET}]{12}$`);
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** Cùng câu lệnh với migrations/0006_web.sql. */
const TABLES = [
  `CREATE TABLE IF NOT EXISTS web_code (
     chat_id INTEGER PRIMARY KEY, code_hash TEXT NOT NULL, expires_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS web_session (
     token_hash TEXT PRIMARY KEY, chat_id INTEGER NOT NULL,
     expires_at INTEGER NOT NULL, last_seen INTEGER NOT NULL)`,
  'CREATE TABLE IF NOT EXISTS web_entry (id TEXT PRIMARY KEY, created_at INTEGER NOT NULL)',
];

const ready = new WeakSet<D1Database>();

/** Tự tạo bảng thay vì chờ chạy migration: deploy từ cloud không có quyền D1. */
async function ensureWebTables(db: D1Database): Promise<void> {
  if (ready.has(db)) return;
  for (const sql of TABLES) await db.prepare(sql).run();
  ready.add(db);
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

/** Mở phiên mới. `cookie` là header Set-Cookie, `cancel` xoá phiên khi chưa kịp dùng. */
export async function openSession(
  db: D1Database, chatId: number,
): Promise<{ cookie: string; cancel: () => Promise<unknown> }> {
  const now = Date.now();
  await db.prepare('DELETE FROM web_session WHERE expires_at <= ? OR last_seen <= ?')
    .bind(now, now - SESSION_IDLE_MS).run();
  await db.prepare('DELETE FROM web_entry WHERE created_at <= ?').bind(now - ENTRY_ID_TTL_MS).run();

  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const token = btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const hash = await sha256Base64Url(token);
  await db.prepare(
    'INSERT INTO web_session (token_hash, chat_id, expires_at, last_seen) VALUES (?, ?, ?, ?)',
  ).bind(hash, chatId, now + SESSION_MAX_MS, now).run();
  return {
    cookie: `${COOKIE}=${token}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${SESSION_MAX_MS / 1000}`,
    cancel: () => db.prepare('DELETE FROM web_session WHERE token_hash = ?').bind(hash).run(),
  };
}

export const EXPIRED_COOKIE = `${COOKIE}=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0`;

function tokenOf(req: Request): string | null {
  for (const part of (req.headers.get('cookie') ?? '').split(';')) {
    const [name, value = ''] = part.trim().split('=');
    if (name === COOKIE) return TOKEN.test(value) ? value : null;
  }
  return null;
}

/** Tài khoản của phiên, `null` nếu chưa đăng nhập, hết hạn, hoặc tài khoản không còn được phép. */
export async function sessionChat(env: Env, req: Request): Promise<number | null> {
  const token = tokenOf(req);
  if (!token) return null;
  await ensureWebTables(env.DB);
  const now = Date.now();
  const hash = await sha256Base64Url(token);
  const r = await env.DB.prepare(
    'SELECT chat_id, last_seen FROM web_session WHERE token_hash = ? AND expires_at > ? AND last_seen > ?',
  ).bind(hash, now, now - SESSION_IDLE_MS).first<{ chat_id: number; last_seen: number }>();
  if (!r || !allowedChatIds(env).includes(String(r.chat_id))) return null;
  if (now - r.last_seen > TOUCH_EVERY_MS) {
    await env.DB.prepare('UPDATE web_session SET last_seen = ? WHERE token_hash = ?').bind(now, hash).run();
  }
  return r.chat_id;
}

export async function closeSession(db: D1Database, req: Request): Promise<void> {
  const token = tokenOf(req);
  if (!token) return;
  await db.prepare('DELETE FROM web_session WHERE token_hash = ?')
    .bind(await sha256Base64Url(token)).run();
}

/** Đăng xuất mọi thiết bị của mọi tài khoản và huỷ mã đang chờ: tất cả là của cùng một người. */
export async function closeAllSessions(db: D1Database): Promise<number> {
  await ensureWebTables(db);
  await db.prepare('DELETE FROM web_code').run();
  return (await db.prepare('DELETE FROM web_session').run()).meta.changes;
}

/** `false` = lần bấm Lưu này đã được nhận trước đó. */
export async function claimEntryId(db: D1Database, id: string): Promise<boolean> {
  const r = await db.prepare('INSERT OR IGNORE INTO web_entry (id, created_at) VALUES (?, ?)')
    .bind(id, Date.now()).run();
  return r.meta.changes > 0;
}

export async function releaseEntryId(db: D1Database, id: string): Promise<void> {
  await db.prepare('DELETE FROM web_entry WHERE id = ?').bind(id).run();
}
