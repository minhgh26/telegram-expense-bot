import type { RowValues } from './graph/sheet';
import type { ExactEntry } from './handlers/write';
import { decodeStoredEntry } from './parse/message';

/**
 * Hàng đợi ghi vào Excel (bảng `outbox`) và nhật ký thao tác (bảng `entry_event`) — xem docs/adr/0005.
 * Hàng đợi giữ trạng thái HIỆN TẠI của khoản chưa xong; nhật ký chỉ thêm. Hai bảng luôn đổi trong
 * cùng một batch, nên không có thao tác nào thiếu dòng nhật ký.
 */
export type QueuedEntry = ExactEntry & {
  /** Mã của khoản, cũng là mã trên các nút dưới tin Telegram. Khoản xếp hàng từ bản bot cũ thì chưa có. */
  entryId?: string;
  /**
   * Số dòng giống hệt khoản này trên sheet, đếm NGAY TRƯỚC khi gửi lệnh thêm dòng. Có số này mà
   * chưa `written` nghĩa là lượt trước đứt giữa chừng: đếm lại, nhiều hơn thì dòng đã vào Excel rồi.
   */
  before?: number;
  /** Dòng chắc chắn đã nằm trong Excel, chỉ còn định dạng, báo tin và dọn bảng. */
  written?: true;
  /** Đã báo người dùng là khoản đang bị giữ lại. */
  told?: true;
};

export interface Queued {
  id: number; chatId: number; attempts: number; createdAt: number; entry: QueuedEntry;
}

export type EntryAction =
  | 'received' | 'writing' | 'written' | 'failed' | 'gave_up'
  | 'amount' | 'category' | 'undone' | 'edit_failed'
  /** Từ trang web: quay lại bản trước, và lấy lại khoản đã hoàn tác. */
  | 'reverted' | 'restored'
  /** Người dùng sửa tay trong Excel, bot nhận ra khi so với D1; rồi mốc đã báo người dùng tới đâu. */
  | 'excel_added' | 'excel_edited' | 'excel_removed' | 'excel_reported';

/** Chỉ vào nhật ký, không vào khoản. */
export interface ReceivedExtra {
  /** Nguyên văn tin gõ ở ô chat của trang web, để mở lại trang vẫn thấy (`listSaid`). */
  said?: string;
  /** Người dùng đã đổi nhóm mà AI chọn cho ảnh biên lai (`categoryHabits`). */
  fixed?: true;
}

export interface EntryEvent { entryId: string | null; chatId: number; action: EntryAction; detail?: unknown }

/** Quá số lần này thì bot báo người dùng một lần rồi thôi thử. */
export const MAX_ATTEMPTS = 20;

/** Cùng câu lệnh với migrations/0011_entry_event.sql, 0012_entry_event_index.sql và 0013_expense.sql. */
const TABLES = [
  `CREATE TABLE IF NOT EXISTS entry_event (
     id INTEGER PRIMARY KEY AUTOINCREMENT, entry_id TEXT, chat_id INTEGER NOT NULL,
     action TEXT NOT NULL, detail TEXT, created_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS excel_lock (
     id INTEGER PRIMARY KEY CHECK (id = 1), owner TEXT NOT NULL, expires INTEGER NOT NULL)`,
  'CREATE INDEX IF NOT EXISTS entry_event_by_entry ON entry_event (entry_id)',
  // Mỗi phút tìm chỗ sửa tay chưa báo: không có chỉ mục thì lần nào cũng quét cả nhật ký.
  'CREATE INDEX IF NOT EXISTS entry_event_action ON entry_event (action, id)',
];
const ready = new WeakSet<D1Database>();

/** Tự tạo bảng thay vì chờ chạy migration: deploy từ cloud không có quyền D1. */
export async function ensureQueueTables(db: D1Database): Promise<void> {
  if (ready.has(db)) return;
  await db.batch(TABLES.map((sql) => db.prepare(sql)));
  ready.add(db);
}

export const eventStatement = (db: D1Database, e: EntryEvent) => db.prepare(
  'INSERT INTO entry_event (entry_id, chat_id, action, detail, created_at) VALUES (?, ?, ?, ?, ?)',
).bind(e.entryId, e.chatId, e.action, e.detail === undefined ? null : JSON.stringify(e.detail), Date.now());

const eventOf = (db: D1Database, it: Queued, action: EntryAction, detail?: unknown) =>
  eventStatement(db, { entryId: it.entry.entryId ?? null, chatId: it.chatId, action, detail });

const payload = (db: D1Database, it: Queued) =>
  db.prepare('UPDATE outbox SET payload_json = ? WHERE id = ?').bind(JSON.stringify(it.entry), it.id);
const remove = (db: D1Database, it: Queued) =>
  db.prepare('DELETE FROM outbox WHERE id = ?').bind(it.id);

/**
 * Nhận một khoản. `webId` là mã của lần bấm Lưu trên trang web, lưu cùng batch với khoản: gửi lại
 * thì không thành hai khoản, và không có lúc nào mã đã nhận mà khoản thì mất. `false` = đã nhận rồi.
 */
export async function enqueue(
  db: D1Database, chatId: number, entry: QueuedEntry & { entryId: string }, webId?: string,
  action: 'received' | 'restored' = 'received',
  extra?: ReceivedExtra,
  also: D1PreparedStatement[] = [],
): Promise<boolean> {
  await ensureQueueTables(db);
  try {
    await db.batch([
      ...(webId ? [db.prepare('INSERT INTO web_entry (id, created_at) VALUES (?, ?)').bind(webId, Date.now())] : []),
      db.prepare('INSERT INTO outbox (chat_id, payload_json, created_at) VALUES (?, ?, ?)')
        .bind(chatId, JSON.stringify(entry), Date.now()),
      eventStatement(db, { entryId: entry.entryId, chatId, action, detail: extra ? { ...entry, ...extra, webId } : entry }),
      ...also,
    ]);
    return true;
  } catch (err) {
    if (webId && /UNIQUE constraint failed: web_entry/i.test(String(err))) return false;
    throw err;
  }
}

interface Row { id: number; chat_id: number; payload_json: string; attempts: number; created_at: number }
const COLUMNS = 'id, chat_id, payload_json, attempts, created_at';
const toQueued = (r: Row | null): Queued | null => (r ? {
  id: r.id, chatId: r.chat_id, attempts: r.attempts, createdAt: r.created_at,
  entry: decodeStoredEntry<QueuedEntry>(r.payload_json) as QueuedEntry,
} : null);

/** Chưa hỏng lần nào, kể cả vì hết quyền (lỗi đó không tăng `attempts`). */
const FRESH = "attempts = 0 AND json_extract(payload_json, '$.told') IS NULL";

/** Khoản kế tiếp sau `afterId`. `fresh` = chỉ khoản chưa hỏng lần nào; khoản đã hỏng để cron thử lại. */
export async function nextQueued(db: D1Database, afterId: number, fresh: boolean): Promise<Queued | null> {
  return toQueued(await db.prepare(
    `SELECT ${COLUMNS} FROM outbox WHERE id > ? AND ${fresh ? FRESH : 'attempts < ?'} ORDER BY id LIMIT 1`,
  ).bind(afterId, ...(fresh ? [] : [MAX_ATTEMPTS])).first<Row>());
}

/** Mọi khoản còn được thử ghi, của mọi tài khoản, cũ trước. */
export async function listQueued(db: D1Database): Promise<Queued[]> {
  const { results } = await db.prepare(
    `SELECT ${COLUMNS} FROM outbox WHERE attempts < ? ORDER BY id`,
  ).bind(MAX_ATTEMPTS).all<Row>();
  return results.map((r) => toQueued(r)!);
}

export async function countQueued(db: D1Database, fresh = false): Promise<number> {
  const r = await db.prepare(`SELECT COUNT(*) AS n FROM outbox WHERE ${fresh ? FRESH : 'attempts < ?'}`)
    .bind(...(fresh ? [] : [MAX_ATTEMPTS])).first<{ n: number }>();
  return r?.n ?? 0;
}

export async function findQueued(db: D1Database, chatId: number, entryId: string): Promise<Queued | null> {
  return toQueued(await db.prepare(
    `SELECT ${COLUMNS} FROM outbox
      WHERE chat_id = ? AND attempts < ? AND json_extract(payload_json, '$.entryId') = ?`,
  ).bind(chatId, MAX_ATTEMPTS, entryId).first<Row>());
}

/**
 * Khoản đang chờ mới nhất của chat, CHỈ KHI nó được nhận sau khoản ghi vào Excel gần nhất —
 * lúc đó nó mới là "khoản gần nhất" mà /undo nói tới.
 */
export async function newestQueued(db: D1Database, chatId: number): Promise<Queued | null> {
  return toQueued(await db.prepare(
    `SELECT ${COLUMNS} FROM outbox WHERE chat_id = ? AND attempts < ?
        AND created_at > COALESCE((SELECT created_at FROM last_write WHERE chat_id = ?), 0)
      ORDER BY id DESC LIMIT 1`,
  ).bind(chatId, MAX_ATTEMPTS, chatId).first<Row>());
}

/** Lưu nội dung mới của khoản đang chờ (sửa tiền, đổi nhóm, đánh dấu bắt đầu ghi). */
export async function changeQueued(
  db: D1Database, it: Queued, action: EntryAction, detail?: unknown,
): Promise<void> {
  await db.batch([payload(db, it), eventOf(db, it, action, detail)]);
}

export async function dropQueued(
  db: D1Database, it: Queued, action?: EntryAction, detail?: unknown,
): Promise<void> {
  await db.batch([remove(db, it), ...(action ? [eventOf(db, it, action, detail)] : [])]);
}

/** Lỗi hết quyền không tính là một lần thử: chờ cấp quyền lại bao lâu cũng không mất khoản. */
export async function failQueued(
  db: D1Database, it: Queued, err: string, counts: boolean,
): Promise<void> {
  const last = counts && it.attempts + 1 >= MAX_ATTEMPTS;
  await db.batch([
    db.prepare('UPDATE outbox SET payload_json = ?, attempts = attempts + ?, last_error = ? WHERE id = ?')
      .bind(JSON.stringify(it.entry), Number(counts), err.slice(0, 500), it.id),
    eventOf(db, it, last ? 'gave_up' : 'failed', { error: err.slice(0, 500), attempt: it.attempts + 1 }),
  ]);
}

export interface WrittenRow {
  sheet: string; table: string; index: number | null; values: RowValues;
  /** Các khoản đang chờ khác giống hệt khoản này: có thêm một dòng nên mốc đếm của chúng phải tăng theo. */
  twins: Queued[];
}

/** Dòng đã vào Excel: đánh dấu, lưu cho /undo, ghi nhật ký, cùng `extra` — tất cả hoặc không gì cả. */
export async function markWritten(
  db: D1Database, it: Queued, r: WrittenRow, extra: D1PreparedStatement[] = [],
): Promise<void> {
  const [description, serial, amount] = r.values;
  const index = r.index ?? -1;
  await db.batch([
    payload(db, it),
    eventOf(db, it, 'written', { table: r.table, index: r.index, values: r.values }),
    // `created_at` là lúc NHẬN khoản, và khoản nhận sau không bị khoản nhận trước (ghi trễ) đè lên:
    // /undo phải trỏ vào khoản người dùng gõ gần nhất, không phải khoản vào Excel gần nhất.
    db.prepare(
      `INSERT INTO last_write (chat_id, sheet, table_name, row_index, values_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(chat_id) DO UPDATE SET sheet = excluded.sheet, table_name = excluded.table_name,
         row_index = excluded.row_index, values_json = excluded.values_json,
         created_at = excluded.created_at
       WHERE excluded.created_at >= last_write.created_at`,
    ).bind(it.chatId, r.sheet, r.table, index, JSON.stringify(r.values), it.createdAt),
    db.prepare(
      `INSERT INTO write_log (table_name, row_index, description, amount, date_serial, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).bind(r.table, index, description, amount, serial, Date.now()),
    ...r.twins.map((t) => payload(db, { ...t, entry: { ...t.entry, before: t.entry.before! + 1 } })),
    ...extra,
  ]);
}
