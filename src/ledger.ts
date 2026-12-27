import { CATEGORIES, type CategoryKey } from './config';
import { type RowDiff, type StoredRow, diffRows } from './graph/diff';
import { type BookRow, addRow, bookRows, removeRow } from './graph/month';
import { sha256Base64Url } from './graph/pkce';
import type { RowValues, SheetData } from './graph/sheet';
import { addToSummary } from './graph/summary';
import { fromExcelSerial, serialYear } from './parse/date';
import { eventStatement } from './queue';

/**
 * Bản chép của Excel trong D1 — xem docs/adr/0006. Excel vẫn là sổ chính.
 * `sheet_copy` giữ nguyên bản từng sheet cho các lệnh xem; `expense` giữ từng khoản kèm mã, để so ra
 * chỗ sửa tay. Hai bảng chỉ được đổi khi đang giữ khoá Excel.
 */
const TABLES = [
  `CREATE TABLE IF NOT EXISTS expense (
     entry_id TEXT PRIMARY KEY, year INTEGER NOT NULL, month INTEGER NOT NULL, category TEXT NOT NULL,
     description TEXT NOT NULL, serial REAL, amount REAL NOT NULL, updated_at INTEGER NOT NULL)`,
  'CREATE INDEX IF NOT EXISTS expense_month ON expense (year, month)',
  `CREATE TABLE IF NOT EXISTS sheet_copy (
     year INTEGER NOT NULL, month INTEGER NOT NULL, address TEXT NOT NULL, values_json TEXT NOT NULL,
     ctag TEXT, synced_at INTEGER NOT NULL, touched_at INTEGER NOT NULL DEFAULT 0,
     candidate TEXT, candidate_at INTEGER, PRIMARY KEY (year, month))`,
  `CREATE TABLE IF NOT EXISTS book_state (
     year INTEGER PRIMARY KEY, ctag TEXT NOT NULL, since INTEGER NOT NULL, checked_at INTEGER NOT NULL)`,
];
const ready = new WeakSet<D1Database>();

/** Cùng câu lệnh với migrations/0013_expense.sql; tự tạo vì deploy từ cloud không có quyền D1. */
export async function ensureLedger(db: D1Database): Promise<void> {
  if (ready.has(db)) return;
  await db.batch(TABLES.map((sql) => db.prepare(sql)));
  ready.add(db);
}

const MINUTE = 60_000;
/** Lâu hơn thế mà chưa đối chiếu được với file thì không tin bản chép nữa, đọc thẳng Excel. */
const FRESH_MS = 15 * MINUTE;
/** Dấu nội dung phải đứng yên chừng này mới tin là đã đọc đúng bản mới: OneDrive có lúc trả bản cũ. */
const SETTLE_MS = 2 * MINUTE;
/** Chỗ khác phải còn nguyên ở lần đọc sau chừng này mới được coi là sửa tay. */
const CONFIRM_MS = 1.5 * MINUTE;
/** Bot vừa đổi sheet này thì bản đọc thiếu khoản đó có thể chỉ là bản cũ. */
const AFTER_WRITE_MS = 5 * MINUTE;

/** Bản chép của một sheet tháng, `null` nếu chưa có hoặc quá cũ. */
export async function readCopy(db: D1Database, year: number, month: number): Promise<SheetData | null> {
  await ensureLedger(db);
  const r = await db.prepare(
    `SELECT address, values_json FROM sheet_copy c LEFT JOIN book_state b ON b.year = c.year
      WHERE c.year = ? AND c.month = ? AND address <> ''
        AND CASE WHEN c.ctag = b.ctag THEN b.checked_at ELSE c.synced_at END > ?`,
  ).bind(year, month, Date.now() - FRESH_MS).first<{ address: string; values_json: string }>();
  return r ? { address: r.address, values: JSON.parse(r.values_json) } : null;
}

/** Một dòng bot vừa thêm, bỏ hay đổi trong Excel. */
export interface LedgerRow { category: CategoryKey; values: RowValues }
export interface LedgerChange { from?: LedgerRow; to?: LedgerRow }

const newHandId = () => `x-${crypto.randomUUID()}`;

/**
 * Các câu lệnh đưa một thay đổi của BOT vào bản chép. Chạy khi còn giữ khoá Excel, sau khi Excel đã đổi:
 * thiếu bước này thì lần so sau bot tưởng người dùng sửa tay. Ngày của khoản không đổi khi sửa, nên
 * `from` và `to` luôn ở cùng một sheet. Tháng chưa được chép thì không có gì để làm.
 */
export async function changeStatements(
  db: D1Database, entryId: string | null, { from, to }: LedgerChange,
): Promise<D1PreparedStatement[]> {
  await ensureLedger(db);
  const serial = (to ?? from)!.values[1];
  const year = serialYear(serial);
  const month = fromExcelSerial(serial).m;
  const copy = await db.prepare(
    'SELECT address, values_json FROM sheet_copy WHERE year = ? AND month = ?',
  ).bind(year, month).first<{ address: string; values_json: string }>();
  if (!copy?.address) return [];

  const sheet: SheetData = { address: copy.address, values: JSON.parse(copy.values_json) };
  for (const [row, sign] of [[from, -1], [to, 1]] as const) {
    if (!row) continue;
    const { label, spend } = CATEGORIES[row.category];
    addToSummary(sheet, label, sign * row.values[2], spend);
    (sign < 0 ? removeRow : addRow)(sheet, label, row.values, spend);
  }

  const now = Date.now();
  const saveSheet = db.prepare(
    `UPDATE sheet_copy SET values_json = ?, touched_at = ?, candidate = NULL, candidate_at = NULL
      WHERE year = ? AND month = ?`,
  ).bind(JSON.stringify(sheet.values), now, year, month);

  const cells = (r: LedgerRow) => [r.values[0].trim(), r.values[1], r.values[2]] as const;
  // Đúng mã của khoản. Khoản không có mã trong bảng thì chỉ được nhận dòng gõ tay giống hệt, không lấy dòng của
  // khoản khác: lẫn mã một lần là các nút sửa nhầm khoản mãi về sau. Không biết mã (/undo) thì theo nội dung.
  const drop = from && db.prepare(
    `DELETE FROM expense WHERE entry_id = (SELECT entry_id FROM expense
      WHERE entry_id = ?1 OR (year = ?2 AND month = ?3 AND description = ?4 AND serial = ?5 AND amount = ?6
        AND (?1 IS NULL OR entry_id LIKE 'x-%'))
      ORDER BY entry_id IS ?1 DESC, category = ?7 DESC LIMIT 1)`,
  ).bind(entryId, year, month, ...cells(from), from.category);
  const add = to && db.prepare('INSERT OR REPLACE INTO expense VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(entryId ?? newHandId(), year, month, to.category, ...cells(to), now);
  return [saveSheet, ...(drop ? [drop] : []), ...(add ? [add] : [])];
}

/** `changeStatements` rồi chạy luôn. */
export async function recordChange(
  db: D1Database, entryId: string | null, change: LedgerChange,
): Promise<void> {
  const statements = await changeStatements(db, entryId, change);
  if (statements.length) await db.batch(statements);
}

/**
 * Số khoản KHÁC `entryId` mà bảng khoản đang nhớ với đúng nội dung này. Khoản không có mã trong bảng thì dòng gõ
 * tay giống hệt được coi là của nó: sửa nhiều ô rồi trả lại như cũ thì dòng mang mã mới.
 */
export async function countOthers(db: D1Database, entryId: string | null, r: LedgerRow): Promise<number> {
  await ensureLedger(db);
  const [description, serial, amount] = r.values;
  const n = await db.prepare(
    `SELECT COUNT(*) AS n FROM expense WHERE year = ?1 AND month = ?2 AND category = ?3
        AND description = ?4 AND serial = ?5 AND amount = ?6 AND entry_id IS NOT ?7
        AND (entry_id LIKE 'w-%' OR EXISTS (SELECT 1 FROM expense WHERE entry_id = ?7))`,
  ).bind(serialYear(serial), fromExcelSerial(serial).m, r.category, description.trim(), serial, amount, entryId)
    .first<{ n: number }>();
  return n!.n;
}

/**
 * Chỗ sửa tay mà bot tự thấy khi đi tìm dòng của khoản, sớm hơn lần so định kỳ: đưa vào bản chép và nhật ký.
 * `from` và `to` phải cùng một sheet.
 */
export async function noteHandEdit(
  db: D1Database, chatId: number, entryId: string, from: LedgerRow, to: LedgerRow,
): Promise<void> {
  const place = ({ category, values: [description, serial, amount] }: LedgerRow): PlacedRow => ({
    category, description: description.trim(), serial, amount, year: serialYear(serial), month: fromExcelSerial(serial).m,
  });
  await db.batch([
    ...await changeStatements(db, entryId, { from, to }),
    eventStatement(db, { entryId, chatId, action: 'excel_edited', detail: { from: place(from), to: place(to) } }),
  ]);
}

const REPLACED_WITHIN_MS = 15 * MINUTE;

/**
 * Dòng lạ xuất hiện cùng lúc khoản này biến mất, còn trong Excel và giống nó ít nhất một ô. Sửa hai ô một lúc hay
 * dời dòng sang sheet tháng khác thì lần so chỉ thấy "mất một dòng, thêm một dòng", nên đây có thể vẫn là khoản đó.
 */
export async function replacementOf(db: D1Database, removedStep: number): Promise<PlacedRow | null> {
  await ensureLedger(db);
  return db.prepare(
    `SELECT e.category, e.description, e.serial, e.amount, e.year, e.month
       FROM entry_event gone
       JOIN entry_event a ON a.action = 'excel_added' AND a.entry_id LIKE 'x-%'
        AND a.created_at BETWEEN gone.created_at - ?1 AND gone.created_at + ?1
       JOIN expense e ON e.entry_id = a.entry_id
      WHERE gone.id = ?2 AND gone.action = 'excel_removed'
        AND (e.description = gone.detail->>'$.from.description' OR e.serial = gone.detail->>'$.from.serial'
          OR e.amount = gone.detail->>'$.from.amount')
      LIMIT 1`,
  ).bind(REPLACED_WITHIN_MS, removedStep).first<PlacedRow>();
}

/** Còn sheet nào cùng năm chưa đọc lại từ lúc dòng bị mất? Dòng có thể đã được dời sang đó. */
export async function unreadSince(db: D1Database, year: number, removedStep: number): Promise<boolean> {
  await ensureLedger(db);
  return await db.prepare(
    `SELECT 1 AS x FROM sheet_copy c JOIN book_state b ON b.year = c.year
      WHERE c.year = ? AND c.address <> '' AND c.ctag IS NOT b.ctag
        AND c.synced_at < (SELECT created_at FROM entry_event WHERE id = ?) LIMIT 1`,
  ).bind(year, removedStep).first() !== null;
}

export interface BookState { ctag: string; settled: boolean }

/**
 * Ghi nhận dấu nội dung vừa hỏi được. Dấu đổi thì mọi bản chép theo dấu cũ được chốt là đúng tới
 * lần hỏi trước đó.
 */
export async function noteContentTag(db: D1Database, year: number, ctag: string): Promise<BookState> {
  await ensureLedger(db);
  const now = Date.now();
  const old = await db.prepare('SELECT ctag, since, checked_at FROM book_state WHERE year = ?')
    .bind(year).first<{ ctag: string; since: number; checked_at: number }>();
  const since = old?.ctag === ctag ? old.since : now;
  await db.batch([
    ...(old && old.ctag !== ctag ? [
      db.prepare('UPDATE sheet_copy SET synced_at = ?, ctag = NULL WHERE year = ? AND ctag = ?')
        .bind(old.checked_at, year, old.ctag),
    ] : []),
    db.prepare(
      `INSERT INTO book_state (year, ctag, since, checked_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(year) DO UPDATE SET ctag = excluded.ctag, since = excluded.since,
         checked_at = excluded.checked_at`,
    ).bind(year, ctag, since, now),
  ]);
  return { ctag, settled: now - since >= SETTLE_MS };
}

/** Các tháng của một năm mà bản chép chưa theo kịp dấu nội dung này. */
export async function outdatedMonths(db: D1Database, year: number, ctag: string): Promise<number[]> {
  const { results } = await db.prepare('SELECT month FROM sheet_copy WHERE year = ? AND ctag = ?')
    .bind(year, ctag).all<{ month: number }>();
  const done = new Set(results.map((r) => r.month));
  return Array.from({ length: 12 }, (_, i) => i + 1).filter((m) => !done.has(m));
}

/** File không có sheet tháng này: nhớ lại để khỏi hỏi mãi. */
export async function noteMissingSheet(
  db: D1Database, year: number, month: number, state: BookState,
): Promise<void> {
  await db.prepare(
    `INSERT INTO sheet_copy (year, month, address, values_json, ctag, synced_at) VALUES (?, ?, '', '[]', ?, ?)
     ON CONFLICT(year, month) DO UPDATE SET address = '', values_json = '[]', ctag = excluded.ctag`,
  ).bind(year, month, state.settled ? state.ctag : null, Date.now()).run();
}

interface Meta { address: string; touched_at: number; candidate: string | null; candidate_at: number | null }

/** Một dòng kèm chỗ của nó, trong `detail` của nhật ký. */
export type PlacedRow = BookRow & { year: number; month: number };
export interface ExcelEventDetail {
  from?: PlacedRow; to?: PlacedRow;
  /** Dòng lạ hoá ra là khoản bot đã ghi mà bảng khoản bị thiếu: không phải người dùng thêm. */
  byBot?: true;
}

/** Khoản bot từng ghi vào tháng này → mã, để dòng mới thấy trên sheet nhận lại đúng mã của nó. */
async function botEntries(db: D1Database, month: number, known: Set<string>): Promise<Map<string, string[]>> {
  const { results } = await db.prepare(
    `SELECT id, json_extract(payload_json, '$.tableName') AS t, json_extract(payload_json, '$.valuesJson') AS v
       FROM pending_amount WHERE id LIKE 'w-%' AND json_extract(payload_json, '$.tableName') LIKE ?`,
  ).bind(`%_${month}`).all<{ id: string; t: string; v: string }>();
  const found = new Map<string, string[]>();
  for (const { id, t, v } of results) {
    if (known.has(id) || !t.endsWith(`_${month}`)) continue;
    const [description, serial, amount] = JSON.parse(v) as RowValues;
    const key = JSON.stringify([t.replace(/_\d+$/, ''), description.trim(), serial, amount]);
    found.set(key, [...(found.get(key) ?? []), id]);
  }
  return found;
}

/**
 * Nhận bản sheet vừa đọc từ Excel. CHỈ gọi khi đang giữ khoá và không có khoản nào đang ghi dở vào sheet này.
 *
 * Các dòng giống hệt D1 thì cất luôn. Có dòng khác thì đợi: phải đọc thấy y như vậy lần nữa mới tin, vì
 * OneDrive có lúc trả bản cũ và vì người dùng có thể còn đang gõ. Tin rồi thì cập nhật bảng khoản và ghi
 * vào nhật ký. Lần chép đầu tiên của một tháng không ghi nhật ký.
 */
export async function acceptSheet(
  db: D1Database, chatId: number, year: number, month: number, sheet: SheetData, state: BookState,
): Promise<void> {
  const now = Date.now();
  const meta = await db.prepare(
    'SELECT address, touched_at, candidate, candidate_at FROM sheet_copy WHERE year = ? AND month = ?',
  ).bind(year, month).first<Meta>();
  const { results: old } = await db.prepare(
    'SELECT entry_id AS entryId, category, description, serial, amount FROM expense WHERE year = ? AND month = ?'
    // Hai khoản giống hệt mà mất một dòng: giữ khoản bot ghi, rồi khoản mới hơn, là khoản mà /undo nhắm tới.
    + " ORDER BY entry_id LIKE 'x-%', updated_at DESC, rowid DESC",
  ).bind(year, month).all<StoredRow>();
  const fresh = bookRows(sheet);
  const diff = diffRows(old, fresh);
  const first = !meta?.address;
  const byHand = diff.added.length + diff.removed.length + diff.edited.filter((e) => !e.quiet).length > 0;

  if (byHand && !first) {
    const candidate = await sha256Base64Url(JSON.stringify(fresh));
    if (meta.candidate !== candidate) {
      await db.prepare('UPDATE sheet_copy SET candidate = ?, candidate_at = ? WHERE year = ? AND month = ?')
        .bind(candidate, now, year, month).run();
      return;
    }
    if (now - meta.candidate_at! < CONFIRM_MS || now - meta.touched_at < AFTER_WRITE_MS) return;
  }
  await db.batch([
    ...await diffStatements(db, chatId, year, month, old, diff, !first),
    db.prepare(
      `INSERT INTO sheet_copy (year, month, address, values_json, ctag, synced_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(year, month) DO UPDATE SET address = excluded.address, values_json = excluded.values_json,
         ctag = excluded.ctag, synced_at = excluded.synced_at, candidate = NULL, candidate_at = NULL`,
    ).bind(year, month, sheet.address, JSON.stringify(sheet.values), state.settled ? state.ctag : null, now),
  ]);
}

/** Mỗi loại một câu lệnh, dù bao nhiêu dòng: D1 giới hạn số câu lệnh mỗi lượt chạy. */
async function diffStatements(
  db: D1Database, chatId: number, year: number, month: number,
  old: StoredRow[], { edited, added, removed }: RowDiff, log: boolean,
): Promise<D1PreparedStatement[]> {
  const now = Date.now();
  const place = ({ category, description, serial, amount }: BookRow): PlacedRow =>
    ({ category, description, serial, amount, year, month });
  const events: { id: string; action: string; detail: ExcelEventDetail }[] = [];

  const bots = added.length ? await botEntries(db, month, new Set(old.map((r) => r.entryId))) : null;
  const upserts = added.map((row) => {
    const botId = bots!.get(JSON.stringify([row.category, row.description, row.serial, row.amount]))?.shift();
    const id = botId ?? newHandId();
    events.push({ id, action: 'excel_added', detail: { to: place(row), ...(botId ? { byBot: true } : {}) } });
    return { id, ...row };
  });
  for (const { entryId, from, to, quiet } of edited) {
    upserts.push({ id: entryId, ...to });
    if (!quiet) events.push({ id: entryId, action: 'excel_edited', detail: { from: place(from), to: place(to) } });
  }
  for (const row of removed) events.push({ id: row.entryId, action: 'excel_removed', detail: { from: place(row) } });

  return [
    ...(removed.length ? [
      db.prepare('DELETE FROM expense WHERE entry_id IN (SELECT value FROM json_each(?))')
        .bind(JSON.stringify(removed.map((r) => r.entryId))),
    ] : []),
    ...(upserts.length ? [
      db.prepare(
        `INSERT OR REPLACE INTO expense (entry_id, year, month, category, description, serial, amount, updated_at)
         SELECT value->>'id', ?, ?, value->>'category', value->>'description', value->>'serial', value->>'amount', ?
           FROM json_each(?)`,
      ).bind(year, month, now, JSON.stringify(upserts)),
    ] : []),
    ...(log && events.length ? [
      db.prepare(
        `INSERT INTO entry_event (entry_id, chat_id, action, detail, created_at)
         SELECT value->>'id', ?, value->>'action', value->'detail', ? FROM json_each(?)`,
      ).bind(chatId, now, JSON.stringify(events)),
    ] : []),
  ];
}
