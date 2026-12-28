import type { Env } from '../env';
import { sha256Base64Url } from '../graph/pkce';
import { type Session, isId } from './session';

/**
 * Khoá trang bằng vân tay (passkey / WebAuthn) — xem docs/adr/0007. Máy chủ giữ khoá: phiên đang khoá thì
 * mọi đường dẫn có số liệu trả 423, giao diện chỉ hiện theo. Máy chủ chỉ có khoá công khai, không có vân tay.
 */
const MINUTE = 60_000;
export const MAX_MINUTES = 1440;
/** Trang vẫn mở mà không ai chạm vào thì khoá sau từng này phút, hoặc theo cài đặt nếu dài hơn. */
export const IDLE_MINUTES = 5;
/** Trang báo "còn dùng" mỗi phút một lần, nên cửa phải mở dư ra một phút. */
const SLACK_MINUTES = 1;
const CHALLENGE_TTL_MS = 5 * MINUTE;
const MAX_KEYS = 20;
/** Đã có máy cài vân tay thì máy khác chỉ cài được trong chừng này sau khi nhập mã. */
const ADD_AFTER_CODE_MS = 10 * MINUTE;

const B64 = /^[A-Za-z0-9_-]{1,1400}$/;
const TRANSPORTS = ['internal', 'hybrid', 'usb', 'nfc', 'ble'];
const ES256 = -7;
const RS256 = -257;

const toBase64Url = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function fromBase64Url(v: unknown): Uint8Array<ArrayBuffer> | null {
  if (typeof v !== 'string' || !B64.test(v) || v.length % 4 === 1) return null;
  return Uint8Array.from(atob(v.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
}

/** Đang dùng thì cửa còn mở bao lâu nữa. */
const openMs = (minutes: number | null) => (Math.max(minutes ?? 0, IDLE_MINUTES) + SLACK_MINUTES) * MINUTE;

/** Giữ phiên này mở. `left`: người dùng vừa rời trang, chỉ còn đúng số phút đã đặt (0 = khoá ngay). */
export async function keepOpen(db: D1Database, s: Pick<Session, 'hash'>, minutes: number | null, left = false): Promise<void> {
  await db.prepare(
    `INSERT INTO web_lock (token_hash, open_until) VALUES (?, ?)
     ON CONFLICT(token_hash) DO UPDATE SET open_until = excluded.open_until`,
  ).bind(s.hash, Date.now() + (left ? (minutes ?? 0) * MINUTE : openMs(minutes))).run();
}

interface KeyRow { id: string; transports: string }
const keysQuery = (db: D1Database, chatId: number) =>
  db.prepare('SELECT id, transports FROM web_passkey WHERE chat_id = ? ORDER BY created_at DESC').bind(chatId);
const keysOf = async (db: D1Database, chatId: number) => (await keysQuery(db, chatId).all<KeyRow>()).results;

/** Người ngồi vào một trang đang mở không được cài vân tay của họ rồi dùng nó để tắt khoá. */
const mayAdd = (s: Session, keys: KeyRow[]) => !keys.length || Date.now() - s.since < ADD_AFTER_CODE_MS;

/**
 * Điều màn hình khoá cần biết. `mine`: máy này đã cài vân tay; `any`: có máy nào đó đã cài; `add`: cài được lúc này.
 * Đang khoá thì kèm luôn đề bài, để máy quét ngay, khỏi thêm một lượt hỏi.
 */
export async function lockState(db: D1Database, s: Session) {
  const start = s.open ? null : await askKey(db, s);
  const keys = start ? start.keys : await keysOf(db, s.chatId);
  return {
    open: s.open, minutes: s.minutes, mine: keys.some((k) => k.id === s.key), any: keys.length > 0, add: mayAdd(s, keys),
    free: s.free,
    ...(start && keys.length ? { start: start.ask } : {}),
  };
}

/** Đề bài dùng một lần để máy ký. `all` là các vân tay đã cài; máy này cài rồi thì chỉ hỏi đúng cái đó. */
async function askKey(db: D1Database, s: Session) {
  const challenge = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const [, found] = await db.batch<KeyRow>([
    db.prepare(
      `INSERT INTO web_lock (token_hash, open_until, challenge, challenge_until) VALUES (?, 0, ?, ?)
       ON CONFLICT(token_hash) DO UPDATE SET challenge = excluded.challenge, challenge_until = excluded.challenge_until`,
    ).bind(s.hash, challenge, Date.now() + CHALLENGE_TTL_MS),
    keysQuery(db, s.chatId),
  ]);
  const keys = found!.results;
  const mine = keys.filter((k) => k.id === s.key);
  const open = ({ id, transports }: KeyRow) => ({ id, transports: JSON.parse(transports) as string[] });
  return { keys, ask: { challenge, ask: (mine.length ? mine : keys).map(open), all: keys.map(open) } };
}

export const startKey = async (db: D1Database, s: Session) => (await askKey(db, s)).ask;

/**
 * Đúng loại việc, đúng trang này; trả về câu lệnh tiêu đề bài, phải đổi đúng một dòng mới là đúng đề bài đang chờ.
 * Đề bài bị xoá ngay khi đem ra dùng, dù sau đó có hỏng.
 */
function useChallenge(
  db: D1Database, s: Session, raw: Uint8Array, type: string, origin: string,
): D1PreparedStatement | null {
  let c: Record<string, unknown>;
  try { c = JSON.parse(new TextDecoder().decode(raw)) as Record<string, unknown>; } catch { return null; }
  if (typeof c !== 'object' || c === null || c.type !== type || c.origin !== origin || c.crossOrigin === true) return null;
  if (typeof c.challenge !== 'string') return null;
  return db.prepare(
    'UPDATE web_lock SET challenge = NULL WHERE token_hash = ? AND challenge = ? AND challenge_until > ?',
  ).bind(s.hash, c.challenge, Date.now());
}

const PRESENT = 0x01;
const VERIFIED = 0x04;
const HAS_KEY = 0x40;

/** Phần máy tự khai: phải là cho đúng tên miền này, và máy đã thật sự kiểm người dùng (vân tay, mặt hoặc mã khoá máy). */
async function checkDevice(auth: Uint8Array, hostname: string, more = 0): Promise<boolean> {
  const want = PRESENT | VERIFIED | more;
  return auth.length >= 37 && (auth[32]! & want) === want
    && toBase64Url(auth.subarray(0, 32)) === await sha256Base64Url(hostname);
}

const importKey = (spki: Uint8Array<ArrayBuffer>, alg: number) => crypto.subtle.importKey(
  'spki', spki,
  alg === ES256 ? { name: 'ECDSA', namedCurve: 'P-256' } : { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
  false, ['verify'],
);

/** Chữ ký ES256 tới dưới dạng DER (hai số nguyên); WebCrypto đòi hai số 32 byte nối nhau. */
export function rawSignature(der: Uint8Array): Uint8Array<ArrayBuffer> | null {
  if (der[0] !== 0x30 || der[1] !== der.length - 2) return null;
  const out = new Uint8Array(64);
  let at = 2;
  for (const end of [32, 64]) {
    const size = der[at + 1] ?? 0;
    if (der[at] !== 0x02 || size < 1 || at + 2 + size > der.length) return null;
    let n = der.subarray(at + 2, at + 2 + size);
    while (n.length > 1 && n[0] === 0) n = n.subarray(1);
    if (n.length > 32) return null;
    out.set(n, end - n.length);
    at += 2 + size;
  }
  return at === der.length ? out : null;
}

type Body = Record<string, unknown> | null;

/**
 * Lưu khoá công khai của máy này. Không đòi chứng thực của hãng (attestation): chỉ phiên đang mở, và vừa nhập mã nếu
 * đã có máy khác cài, mới tới được đây, và mỗi lần cài đều có tin Telegram. Trả về id, `null` nếu không hợp lệ.
 */
export async function addKey(env: Env, s: Session, url: URL, body: Body, device: string): Promise<string | null> {
  if (!mayAdd(s, await keysOf(env.DB, s.chatId))) return null;
  const [id, spki, auth, client] = [body?.id, body?.key, body?.auth, body?.client].map(fromBase64Url);
  const alg = body?.alg;
  if (!id || !spki || !auth || !client || (alg !== ES256 && alg !== RS256)) return null;
  const used = useChallenge(env.DB, s, client, 'webauthn.create', url.origin);
  if (!used || (await used.run()).meta.changes !== 1) return null;
  if (!await checkDevice(auth, url.hostname, HAS_KEY)) return null;
  // Sau 37 byte đầu là 16 byte loại máy, 2 byte độ dài, rồi id.
  const size = ((auth[53] ?? 0) << 8) | (auth[54] ?? 0);
  if (toBase64Url(auth.subarray(55, 55 + size)) !== body!.id) return null;
  try { await importKey(spki, alg); } catch { return null; }
  const transports = Array.isArray(body!.transports) ? TRANSPORTS.filter((t) => (body!.transports as unknown[]).includes(t)) : [];
  const saved = await env.DB.prepare(
    `INSERT INTO web_passkey (id, chat_id, public_key, alg, counter, transports, device, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`,
  ).bind(
    body!.id, s.chatId, body!.key, alg, new DataView(auth.buffer).getUint32(33), JSON.stringify(transports), device, Date.now(),
  ).run();
  if (saved.meta.changes !== 1) return null;
  await env.DB.prepare(
    `DELETE FROM web_passkey WHERE chat_id = ?1 AND id NOT IN (
       SELECT id FROM web_passkey WHERE chat_id = ?1 ORDER BY created_at DESC, rowid DESC LIMIT ${MAX_KEYS})`,
  ).bind(s.chatId).run();
  await useKey(env.DB, s, body!.id as string);
  return body!.id as string;
}

export const dropKey = (db: D1Database, id: string) =>
  db.prepare('DELETE FROM web_passkey WHERE id = ?').bind(id).run();

const useKey = (db: D1Database, s: Session, id: string) => db.prepare(
  `INSERT INTO web_lock (token_hash, open_until, passkey) VALUES (?, 0, ?)
   ON CONFLICT(token_hash) DO UPDATE SET passkey = excluded.passkey`,
).bind(s.hash, id).run();

/** Vân tay vừa quét là của máy nào đã cài cho tài khoản này; `null` = không nhận. */
export async function checkKey(db: D1Database, s: Session, url: URL, body: Body): Promise<string | null> {
  const [auth, client, signature] = [body?.auth, body?.client, body?.signature].map(fromBase64Url);
  if (!isId(body?.id) || !auth || !client || !signature) return null;
  const use = useChallenge(db, s, client, 'webauthn.get', url.origin);
  if (!use) return null;
  // Gộp hai câu vào một lượt đi về: người dùng đang chờ trang mở.
  const [used, found] = await db.batch<{ public_key: string; alg: number }>([
    use, db.prepare('SELECT public_key, alg FROM web_passkey WHERE id = ? AND chat_id = ?').bind(body.id, s.chatId),
  ]);
  const row = found!.results[0];
  if (used!.meta.changes !== 1 || !row || !await checkDevice(auth, url.hostname)) return null;

  const signed = new Uint8Array(auth.length + 32);
  signed.set(auth);
  signed.set(new Uint8Array(await crypto.subtle.digest('SHA-256', client)), auth.length);
  const sig = row.alg === ES256 ? rawSignature(signature) : signature;
  const how = row.alg === ES256 ? { name: 'ECDSA', hash: 'SHA-256' } : { name: 'RSASSA-PKCS1-v1_5' };
  if (!sig || !await crypto.subtle.verify(how, await importKey(fromBase64Url(row.public_key)!, row.alg), sig, signed)) return null;

  // Máy có đếm số lần ký thì số phải tăng; không tăng nghĩa là khoá có thể đã bị chép. Máy không đếm luôn gửi 0.
  const counter = new DataView(auth.buffer).getUint32(33);
  const fresh = await db.prepare(
    'UPDATE web_passkey SET counter = ?1 WHERE id = ?2 AND (?1 > counter OR (?1 = 0 AND counter = 0))',
  ).bind(counter, body.id).run();
  if (fresh.meta.changes !== 1) return null;
  return body.id;
}

/** Mở khoá bằng vân tay `id`, và nhớ đó là vân tay của máy này. */
export const openWith = (db: D1Database, s: Session, id: string) => db.prepare(
  `INSERT INTO web_lock (token_hash, open_until, passkey) VALUES (?, ?, ?)
   ON CONFLICT(token_hash) DO UPDATE SET open_until = excluded.open_until, passkey = excluded.passkey`,
).bind(s.hash, Date.now() + openMs(s.minutes), id).run();

/** Trang người dùng được chọn có khoá hay không. Trang Cài đặt không nằm ở đây: nó luôn khoá. */
export const PAGES = ['ghi', 'anh', 'thang'] as const;
export type Page = typeof PAGES[number];

export type RuleResult = 'ok' | 'invalid' | 'finger';

/**
 * Đổi cài đặt khoá; `null` = tắt. Tắt hay nới dài thì phải quét vân tay ngay lúc đó (nếu đã có máy cài vân tay):
 * người cầm máy lúc trang còn mở không tự tắt khoá được.
 */
export async function saveRule(db: D1Database, s: Session, url: URL, body: Body): Promise<RuleResult> {
  const minutes = body?.minutes;
  if (minutes !== null && !(Number.isInteger(minutes) && (minutes as number) >= 0 && (minutes as number) <= MAX_MINUTES)) return 'invalid';
  // Trang mở từ trước bản có mục này không gửi `free`: giữ nguyên.
  const free = body?.free === undefined ? s.free : body.free;
  if (!Array.isArray(free) || !free.every((p) => (PAGES as readonly unknown[]).includes(p))) return 'invalid';
  const next = minutes as number | null;
  const weaker = s.minutes !== null && (next === null || next > s.minutes || free.some((p) => !s.free.includes(p as string)));
  if (weaker && (await keysOf(db, s.chatId)).length) {
    const id = await checkKey(db, s, url, body);
    if (id === null) return 'finger';
    await useKey(db, s, id);
  }
  await db.batch([
    db.prepare(
      `INSERT INTO web_lock_rule (chat_id, minutes) VALUES (?, ?)
       ON CONFLICT(chat_id) DO UPDATE SET minutes = excluded.minutes`,
    ).bind(s.chatId, next ?? -1),
    db.prepare('DELETE FROM web_lock_free WHERE chat_id = ?').bind(s.chatId),
    ...[...new Set(free)].map((page) =>
      db.prepare('INSERT INTO web_lock_free (chat_id, page) VALUES (?, ?)').bind(s.chatId, page)),
  ]);
  await keepOpen(db, s, next);
  return 'ok';
}
