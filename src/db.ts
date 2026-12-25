import { DEFERRED_SOURCES, type DeferredSource } from './config';

export interface StoredToken { refreshToken: string; accessToken: string | null; expiresAt: number }
export interface LastWrite { sheet: string; tableName: string; rowIndex: number; valuesJson: string }
export type TakenWrite = LastWrite & { createdAt: number };
export interface PendingEntry { id: string; chatId: number; payloadJson: string }

export async function getToken(db: D1Database): Promise<StoredToken | null> {
  const r = await db.prepare(
    'SELECT refresh_token, access_token, expires_at FROM ms_token WHERE id = 1',
  ).first<{ refresh_token: string; access_token: string | null; expires_at: number }>();
  return r
    ? { refreshToken: r.refresh_token, accessToken: r.access_token, expiresAt: r.expires_at }
    : null;
}

export async function saveToken(db: D1Database, t: StoredToken): Promise<void> {
  await db.prepare(
    `INSERT INTO ms_token (id, refresh_token, access_token, expires_at) VALUES (1, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET refresh_token = excluded.refresh_token,
       access_token = excluded.access_token, expires_at = excluded.expires_at`,
  ).bind(t.refreshToken, t.accessToken, t.expiresAt).run();
}

/**
 * Ghi token vừa xoay, CHỈ KHI D1 vẫn đang giữ đúng token ta đem đi đổi.
 *
 * Hai lượt chạy song song (cron và webhook) cùng đọc một refresh token rồi cùng
 * đem đi đổi thì Microsoft trả về hai token khác nhau và vô hiệu cái cũ hơn.
 * Ghi đè vô điều kiện là lượt ghi sau có thể đặt một token đã chết vào D1 —
 * từ đó bot hỏng vĩnh viễn. Mệnh đề WHERE dưới đây khiến lượt thua ghi trượt.
 *
 * Trả về false = thua cuộc đua. Không phải lỗi: token của ta đã chết, nhưng
 * access token vừa lấy vẫn dùng được hết giờ nên cứ đi tiếp.
 */
export async function saveRotatedToken(
  db: D1Database, redeemed: string, t: StoredToken,
): Promise<boolean> {
  const r = await db.prepare(
    `UPDATE ms_token SET refresh_token = ?, access_token = ?, expires_at = ?
      WHERE id = 1 AND refresh_token = ?`,
  ).bind(t.refreshToken, t.accessToken, t.expiresAt, redeemed).run();
  return r.meta.changes > 0;
}

/** Vứt access token hỏng. KHÔNG đụng refresh_token — đọc-rồi-ghi cột đó là chỗ hỏng. */
export async function clearAccessToken(db: D1Database): Promise<void> {
  await db.prepare(
    'UPDATE ms_token SET access_token = NULL, expires_at = 0 WHERE id = 1',
  ).run();
}

export async function setLastWrite(db: D1Database, chatId: number, w: LastWrite): Promise<void> {
  await db.prepare(
    `INSERT INTO last_write (chat_id, sheet, table_name, row_index, values_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(chat_id) DO UPDATE SET sheet = excluded.sheet, table_name = excluded.table_name,
       row_index = excluded.row_index, values_json = excluded.values_json,
       created_at = excluded.created_at`,
  ).bind(chatId, w.sheet, w.tableName, w.rowIndex, w.valuesJson, Date.now()).run();
}

export async function clearLastWrite(db: D1Database, chatId: number): Promise<void> {
  await db.prepare('DELETE FROM last_write WHERE chat_id = ?').bind(chatId).run();
}

/**
 * Trả lại bản ghi vừa `takeLastWrite` khi /undo chưa xoá được dòng, để gõ /undo lần nữa
 * vẫn được. Trong lúc đó đã có khoản mới hơn thì giữ khoản mới.
 */
export async function restoreLastWrite(
  db: D1Database, chatId: number, w: TakenWrite,
): Promise<void> {
  await db.prepare(
    `INSERT INTO last_write (chat_id, sheet, table_name, row_index, values_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(chat_id) DO NOTHING`,
  ).bind(chatId, w.sheet, w.tableName, w.rowIndex, w.valuesJson, w.createdAt).run();
}

/** Đọc rồi xoá — /undo chỉ dùng được một lần cho mỗi lần ghi. */
export async function takeLastWrite(db: D1Database, chatId: number): Promise<TakenWrite | null> {
  const r = await db.prepare(
    'SELECT sheet, table_name, row_index, values_json, created_at FROM last_write WHERE chat_id = ?',
  ).bind(chatId).first<{
    sheet: string; table_name: string; row_index: number; values_json: string; created_at: number;
  }>();
  if (!r) return null;
  await clearLastWrite(db, chatId);
  return {
    sheet: r.sheet, tableName: r.table_name,
    rowIndex: r.row_index, valuesJson: r.values_json, createdAt: r.created_at,
  };
}

export async function putPending(db: D1Database, p: PendingEntry): Promise<void> {
  await db.prepare(
    'INSERT INTO pending_amount (id, chat_id, payload_json, created_at) VALUES (?, ?, ?, ?)',
  ).bind(p.id, p.chatId, p.payloadJson, Date.now()).run();
}

export async function takePending(db: D1Database, id: string): Promise<PendingEntry | null> {
  const r = await db.prepare(
    'SELECT id, chat_id, payload_json, created_at FROM pending_amount WHERE id = ?',
  ).bind(id).first<{ id: string; chat_id: number; payload_json: string; created_at: number }>();
  if (!r) return null;
  await db.prepare('DELETE FROM pending_amount WHERE id = ?').bind(id).run();
  // Hết hạn sau 1 giờ (spec mục 4.3).
  if (Date.now() - r.created_at > 3_600_000) return null;
  return { id: r.id, chatId: r.chat_id, payloadJson: r.payload_json };
}

/**
 * Khoản đã vào Excel và tin ✅ của nó, để các nút dưới tin biết phải sửa dòng nào.
 *
 * Nằm chung bảng `pending_amount` với khoản mơ hồ chờ nút, phân biệt bằng tiền tố id:
 * cùng dạng (id ngắn → JSON), và nhờ vậy không cần migration. Không hết hạn.
 */
export interface EntryRecord {
  id: string; chatId: number; messageId: number;
  tableName: string; valuesJson: string; entryJson: string;
}

const ENTRY_PREFIX = 'w-';
const AWAIT_PREFIX = 'sua-tien-';
const AWAIT_TTL_MS = 3_600_000;

export const newEntryId = (): string => ENTRY_PREFIX + crypto.randomUUID().slice(0, 8);

const toRecord = (r: { payload_json: string } | null): EntryRecord | null =>
  (r ? JSON.parse(r.payload_json) as EntryRecord : null);

export async function putEntry(db: D1Database, r: EntryRecord): Promise<void> {
  await db.prepare(
    'INSERT OR REPLACE INTO pending_amount (id, chat_id, payload_json, created_at) VALUES (?, ?, ?, ?)',
  ).bind(r.id, r.chatId, JSON.stringify(r), Date.now()).run();
}

export async function getEntry(
  db: D1Database, chatId: number, id: string,
): Promise<EntryRecord | null> {
  if (!id.startsWith(ENTRY_PREFIX)) return null;
  return toRecord(await db.prepare(
    'SELECT payload_json FROM pending_amount WHERE id = ? AND chat_id = ?',
  ).bind(id, chatId).first<{ payload_json: string }>());
}

/**
 * Đọc và xoá trong MỘT câu lệnh: bấm nút hai lần liền nhau thì chỉ một lượt lấy được
 * khoản, lượt kia nhận `null`. Sửa xong (hoặc hỏng) thì người gọi `putEntry` lại.
 */
export async function claimEntry(
  db: D1Database, chatId: number, id: string,
): Promise<EntryRecord | null> {
  if (!id.startsWith(ENTRY_PREFIX)) return null;
  return toRecord(await db.prepare(
    'DELETE FROM pending_amount WHERE id = ? AND chat_id = ? RETURNING payload_json',
  ).bind(id, chatId).first<{ payload_json: string }>());
}

/** Lấy khoản mới nhất có đúng nội dung này — cho /undo, vốn chỉ biết nội dung dòng. */
export async function claimEntryByContent(
  db: D1Database, chatId: number, table: string, valuesJson: string,
): Promise<EntryRecord | null> {
  return toRecord(await db.prepare(
    `DELETE FROM pending_amount WHERE id = (
       SELECT id FROM pending_amount
        WHERE id LIKE '${ENTRY_PREFIX}%' AND chat_id = ?
          AND json_extract(payload_json, '$.tableName') = ?
          AND json_extract(payload_json, '$.valuesJson') = ?
        ORDER BY created_at DESC, rowid DESC LIMIT 1)
     RETURNING payload_json`,
  ).bind(chatId, table, valuesJson).first<{ payload_json: string }>());
}

/** Nhớ rằng tin kế tiếp không có lệnh của chat này là số tiền mới của khoản `entryId`. */
export async function awaitAmount(db: D1Database, chatId: number, entryId: string): Promise<void> {
  await db.prepare(
    'INSERT OR REPLACE INTO pending_amount (id, chat_id, payload_json, created_at) VALUES (?, ?, ?, ?)',
  ).bind(AWAIT_PREFIX + chatId, chatId, JSON.stringify({ entryId }), Date.now()).run();
}

export async function awaitedEntryId(db: D1Database, chatId: number): Promise<string | null> {
  const r = await db.prepare(
    'SELECT payload_json FROM pending_amount WHERE id = ? AND created_at > ?',
  ).bind(AWAIT_PREFIX + chatId, Date.now() - AWAIT_TTL_MS).first<{ payload_json: string }>();
  return r ? (JSON.parse(r.payload_json) as { entryId: string }).entryId : null;
}

export async function stopAwaitingAmount(db: D1Database, chatId: number): Promise<void> {
  await db.prepare('DELETE FROM pending_amount WHERE id = ?').bind(AWAIT_PREFIX + chatId).run();
}

/** Khoản vừa sửa cũng là khoản /undo đang nhớ thì cho /undo trỏ theo; `next` null là đã xoá. */
export async function moveLastWrite(
  db: D1Database, chatId: number,
  old: { tableName: string; valuesJson: string },
  next: { tableName: string; valuesJson: string } | null,
): Promise<void> {
  const where = 'WHERE chat_id = ? AND table_name = ? AND values_json = ?';
  const key = [chatId, old.tableName, old.valuesJson];
  await (next
    ? db.prepare(`UPDATE last_write SET table_name = ?, values_json = ? ${where}`)
      .bind(next.tableName, next.valuesJson, ...key)
    : db.prepare(`DELETE FROM last_write ${where}`).bind(...key)
  ).run();
}

export async function enqueue(db: D1Database, chatId: number, payloadJson: string): Promise<void> {
  await db.prepare(
    'INSERT INTO outbox (chat_id, payload_json, created_at) VALUES (?, ?, ?)',
  ).bind(chatId, payloadJson, Date.now()).run();
}

/** Quá số lần này thì bot báo người dùng một lần rồi thôi thử. */
export const MAX_ATTEMPTS = 20;

export async function dueOutbox(db: D1Database, limit: number) {
  const { results } = await db.prepare(
    'SELECT id, chat_id, payload_json, attempts FROM outbox WHERE attempts < ? ORDER BY id LIMIT ?',
  ).bind(MAX_ATTEMPTS, limit).all<{ id: number; chat_id: number; payload_json: string; attempts: number }>();
  return results.map((r) => ({
    id: r.id, chatId: r.chat_id, payloadJson: r.payload_json, attempts: r.attempts,
  }));
}

/** Số khoản còn được thử ghi lại, của mọi tài khoản. */
export async function countOutbox(db: D1Database): Promise<number> {
  const r = await db.prepare('SELECT COUNT(*) AS n FROM outbox WHERE attempts < ?')
    .bind(MAX_ATTEMPTS).first<{ n: number }>();
  return r?.n ?? 0;
}

export async function isQueued(db: D1Database, id: number): Promise<boolean> {
  return (await db.prepare('SELECT id FROM outbox WHERE id = ?').bind(id).first()) !== null;
}

/**
 * Lấy ra khỏi hàng đợi khoản mới nhất của chat, CHỈ KHI nó mới hơn khoản ghi vào Excel
 * gần nhất — lúc đó nó mới là "khoản gần nhất" mà /undo nói tới.
 */
export async function takeNewestQueued(db: D1Database, chatId: number): Promise<string | null> {
  const r = await db.prepare(
    `DELETE FROM outbox WHERE id = (
       SELECT id FROM outbox WHERE chat_id = ? AND attempts < ?
          AND created_at > COALESCE((SELECT created_at FROM last_write WHERE chat_id = ?), 0)
        ORDER BY id DESC LIMIT 1
     ) RETURNING payload_json`,
  ).bind(chatId, MAX_ATTEMPTS, chatId).first<{ payload_json: string }>();
  return r?.payload_json ?? null;
}

export async function dropOutbox(db: D1Database, id: number): Promise<void> {
  await db.prepare('DELETE FROM outbox WHERE id = ?').bind(id).run();
}

export async function bumpOutbox(db: D1Database, id: number, err: string): Promise<void> {
  await db.prepare('UPDATE outbox SET attempts = attempts + 1, last_error = ? WHERE id = ?')
    .bind(err.slice(0, 500), id).run();
}

export async function logWrite(
  db: D1Database,
  r: {
    tableName: string; rowIndex: number; description: string;
    amount: number; dateSerial: number;
  },
): Promise<void> {
  await db.prepare(
    `INSERT INTO write_log (table_name, row_index, description, amount, date_serial, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).bind(r.tableName, r.rowIndex, r.description, r.amount, r.dateSerial, Date.now()).run();
}

export interface PendingAuth { codeVerifier: string; state: string; expiresAt: number; chatId: number | null }

export async function putPendingAuth(db: D1Database, p: PendingAuth): Promise<void> {
  await db.prepare(
    `INSERT INTO pending_auth (id, code_verifier, state, expires_at, chat_id) VALUES (1, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET code_verifier = excluded.code_verifier,
       state = excluded.state, expires_at = excluded.expires_at, chat_id = excluded.chat_id`,
  ).bind(p.codeVerifier, p.state, p.expiresAt, p.chatId).run();
}

export async function getPendingAuth(db: D1Database): Promise<PendingAuth | null> {
  const r = await db.prepare(
    'SELECT code_verifier, state, expires_at, chat_id FROM pending_auth WHERE id = 1',
  ).first<{ code_verifier: string; state: string; expires_at: number; chat_id: number | null }>();
  return r
    ? { codeVerifier: r.code_verifier, state: r.state, expiresAt: r.expires_at, chatId: r.chat_id }
    : null;
}

export async function clearPendingAuth(db: D1Database): Promise<void> {
  await db.prepare('DELETE FROM pending_auth WHERE id = 1').run();
}

/** Hạn trả: một ngày cố định trong tháng, hoặc số ngày miễn lãi tối đa ngân hàng công bố. */
export type DueRule = { dueDay: number } | { freeDays: number };

/** Lịch trả của một nguồn trả sau. `chatId` là tài khoản đã đặt — tin nhắc gửi về đó. */
export interface PayDue {
  source: DeferredSource; cutoffDay: number; rule: DueRule; chatId: number;
  /** Khoản có ngày đến hết serial này coi như đã trả */
  paidThrough: number;
}

/**
 * Tự tạo bảng thay vì chờ chạy migration: deploy từ cloud không có quyền D1.
 * Cùng câu lệnh với migrations/0005_pay_due.sql.
 */
async function ensurePayDue(db: D1Database): Promise<void> {
  await db.prepare(
    `CREATE TABLE IF NOT EXISTS pay_due (
       source TEXT PRIMARY KEY, cutoff_day INTEGER NOT NULL, due_day INTEGER, free_days INTEGER,
       chat_id INTEGER NOT NULL, paid_through INTEGER NOT NULL,
       reminded_for INTEGER, month_reminded_for INTEGER)`,
  ).run();
}

export async function listPayDue(db: D1Database): Promise<
(PayDue & { remindedFor: number | null; monthRemindedFor: number | null })[]> {
  await ensurePayDue(db);
  const { results } = await db.prepare(
    `SELECT source, cutoff_day, due_day, free_days, chat_id, paid_through, reminded_for,
       month_reminded_for FROM pay_due`,
  ).all<{
    source: string; cutoff_day: number; due_day: number | null; free_days: number | null;
    chat_id: number; paid_through: number; reminded_for: number | null;
    month_reminded_for: number | null;
  }>();
  return (Object.keys(DEFERRED_SOURCES) as DeferredSource[]).flatMap((source) =>
    results.filter((r) => r.source === source).map((r) => ({
      source, cutoffDay: r.cutoff_day, chatId: r.chat_id, paidThrough: r.paid_through,
      rule: r.due_day === null ? { freeDays: r.free_days! } : { dueDay: r.due_day },
      remindedFor: r.reminded_for, monthRemindedFor: r.month_reminded_for,
    })));
}

/** Đặt lại lịch của nguồn đã có thì giữ nguyên mốc đã trả; `paidThrough` chỉ dùng cho nguồn mới. */
export async function savePayDue(db: D1Database, p: PayDue): Promise<void> {
  await ensurePayDue(db);
  await db.prepare(
    `INSERT INTO pay_due (source, cutoff_day, due_day, free_days, chat_id, paid_through)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(source) DO UPDATE SET cutoff_day = excluded.cutoff_day,
       due_day = excluded.due_day, free_days = excluded.free_days, chat_id = excluded.chat_id`,
  ).bind(
    p.source, p.cutoffDay, 'dueDay' in p.rule ? p.rule.dueDay : null,
    'freeDays' in p.rule ? p.rule.freeDays : null, p.chatId, p.paidThrough,
  ).run();
}

export async function deletePayDue(db: D1Database, source: DeferredSource): Promise<void> {
  await ensurePayDue(db);
  await db.prepare('DELETE FROM pay_due WHERE source = ?').bind(source).run();
}

export async function setPaidThrough(
  db: D1Database, source: DeferredSource, serial: number,
): Promise<void> {
  await db.prepare('UPDATE pay_due SET paid_through = ? WHERE source = ?').bind(serial, source).run();
}

/**
 * Giành quyền nhắc ngày `serial`. `false` = hôm đó đã nhắc rồi. Đánh dấu TRƯỚC khi gửi: đánh dấu
 * sau mà ghi D1 lỗi thì cron gửi lại tin đó mỗi 5 phút.
 */
export async function claimReminder(
  db: D1Database, source: DeferredSource, serial: number,
): Promise<boolean> {
  const r = await db.prepare(
    'UPDATE pay_due SET reminded_for = ? WHERE source = ? AND reminded_for IS NOT ?',
  ).bind(serial, source, serial).run();
  return r.meta.changes > 0;
}

/** Gửi hỏng: bỏ dấu để lượt cron sau nhắc lại. */
export async function releaseReminder(db: D1Database, source: DeferredSource): Promise<void> {
  await db.prepare('UPDATE pay_due SET reminded_for = NULL WHERE source = ?').bind(source).run();
}

/** Như `claimReminder`, cho tin nhắc gộp cuối tháng của mọi nguồn. */
export async function claimMonthReminder(db: D1Database, serial: number): Promise<boolean> {
  const r = await db.prepare(
    'UPDATE pay_due SET month_reminded_for = ? WHERE month_reminded_for IS NOT ?',
  ).bind(serial, serial).run();
  return r.meta.changes > 0;
}

export async function releaseMonthReminder(db: D1Database): Promise<void> {
  await db.prepare('UPDATE pay_due SET month_reminded_for = NULL').run();
}
