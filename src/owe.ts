import { CATEGORIES } from './config';
import type { Env } from './env';
import { hasWorkbook, missingWorkbookText } from './graph/workbook-year';
import { undoEntry, WEB_WAIT_MS } from './handlers/edit';
import { acceptEntry } from './handlers/write';
import { type EntryHistory, entryHistory, historiesOf } from './history';
import { parseAmount } from './parse/amount';
import { vnToday } from './parse/date';
import { ensureQueueTables } from './queue';
import { cleanText } from './web/entry';

/**
 * Khoản chi mà người khác đang nợ người dùng — xem docs/adr/0008. Dấu nợ chỉ nằm ở D1, khoản chi trong Excel giữ nguyên.
 * Trả rồi thì có một khoản tiền hoàn ở Thu nhập (`refund_id`). "Đã trả" suy từ chính khoản đó: hoàn tác nó, ở trang web
 * hay bằng nút trong Telegram, thì nợ tự mở lại.
 */
async function ensureTable(db: D1Database): Promise<void> {
  await ensureQueueTables(db);
  await db.prepare(
    `CREATE TABLE IF NOT EXISTS owe (
       entry_id TEXT PRIMARY KEY, who TEXT NOT NULL, amount INTEGER, refund_id TEXT, marked_at INTEGER NOT NULL)`,
  ).run();
}

interface Mark { entry_id: string; who: string; amount: number | null; refund_id: string | null; marked_at: number; paid: number }
/** Khoản tiền hoàn còn trong sổ khi thao tác gần nhất làm đổi chỗ của nó không phải là bỏ nó đi. */
const MARK = `SELECT * FROM (SELECT owe.*, COALESCE((
    SELECT action NOT IN ('undone', 'excel_removed', 'gave_up') FROM entry_event
     WHERE entry_id = owe.refund_id
       AND action IN ('received', 'restored', 'written', 'excel_added', 'excel_edited', 'undone', 'excel_removed', 'gave_up')
     ORDER BY id DESC LIMIT 1), 0) AS paid FROM owe)`;

const markOf = async (db: D1Database, id: string): Promise<Mark | null> => {
  await ensureTable(db);
  return db.prepare(`${MARK} WHERE entry_id = ?`).bind(id).first<Mark>();
};

/** Chỉ khoản chi còn trong sổ mới có người nợ. */
const canOwe = (e: EntryHistory): boolean =>
  (e.status === 'waiting' || e.status === 'excel') && CATEGORIES[e.now.category].spend;

export interface Owe { who: string; amount: number; paid: boolean }
const show = (e: EntryHistory, m: Mark | null | undefined): { canOwe: boolean; owe: Owe | null } => ({
  canOwe: canOwe(e),
  // Khoản được sửa nhỏ đi thì số nợ không lớn hơn cả khoản. Đã trả thì giữ số đã trả.
  owe: m && canOwe(e)
    ? { who: m.who, amount: m.paid ? m.amount! : Math.min(m.amount ?? e.now.amount, e.now.amount), paid: Boolean(m.paid) } : null,
});

/** Dấu nợ của các khoản đang hiện. Tối đa một trang lịch sử, trong giới hạn 100 tham số của D1. */
export async function owesOf(db: D1Database, entries: EntryHistory[]): Promise<Map<string, ReturnType<typeof show>>> {
  await ensureTable(db);
  const { results } = entries.length
    ? await db.prepare(`${MARK} WHERE entry_id IN (${entries.map(() => '?').join()})`)
      .bind(...entries.map((e) => e.id)).all<Mark>()
    : { results: [] };
  const marks = new Map(results.map((m) => [m.entry_id, m]));
  return new Map(entries.map((e) => [e.id, show(e, marks.get(e.id))]));
}

const CHUNK = 90;
/** Mọi khoản còn đang nợ, mới đánh dấu trước, và vài tên dùng gần đây để chạm thay vì gõ. */
export async function listOwing(db: D1Database): Promise<{ entries: EntryHistory[]; total: number; names: string[] }> {
  await ensureTable(db);
  const [{ results: marks }, { results: names }] = await Promise.all([
    db.prepare(`${MARK} WHERE paid = 0 ORDER BY marked_at DESC`).all<Mark>(),
    db.prepare("SELECT who FROM owe WHERE who <> '' GROUP BY who ORDER BY MAX(marked_at) DESC LIMIT 3").all<{ who: string }>(),
  ]);
  const entries: EntryHistory[] = [];
  let total = 0;
  for (let i = 0; i < marks.length; i += CHUNK) {
    const part = marks.slice(i, i + CHUNK);
    const found = await historiesOf(db, part.map((m) => m.entry_id));
    for (const m of part) {
      const e = found.get(m.entry_id);
      const owe = e && show(e, m).owe;
      if (owe) { entries.push(e); total += owe.amount; }
    }
  }
  return { entries, total, names: names.map((n) => n.who) };
}

type Failure = { error: string; status: number };
const no = (error: string, status: number): Failure => ({ error, status });
const MAX_NAME = 40;

/** Đánh dấu, sửa tên hay số nợ, hoặc bỏ dấu (`on: false`). Trường nào không gửi thì giữ nguyên. */
export async function saveOwe(db: D1Database, id: string, body: Record<string, unknown>): Promise<Failure | null> {
  const { on, who, amount } = body;
  if (typeof on !== 'boolean' || (who !== undefined && typeof who !== 'string')
    || (amount !== undefined && amount !== null && typeof amount !== 'string')) return no('Yêu cầu không hợp lệ.', 400);
  const e = await entryHistory(db, id);
  if (!e) return no('Không có khoản này.', 404);
  if (!canOwe(e)) return no('Chỉ đánh dấu nợ được khoản chi còn trong sổ.', 409);
  const old = await markOf(db, id);
  if (old?.paid) return no('Khoản này đã trả rồi. Hoàn tác "Đã trả" trước đã.', 409);
  if (!on) {
    await db.prepare('DELETE FROM owe WHERE entry_id = ?').bind(id).run();
    return null;
  }
  const name = who === undefined ? old?.who ?? '' : cleanText(who);
  if (name.length > MAX_NAME) return no(`Tên dài quá ${MAX_NAME} ký tự.`, 422);
  let owed = amount === undefined ? old?.amount ?? null : null;
  if (typeof amount === 'string') {
    const read = parseAmount(amount.replace(/\s/g, '').slice(0, 20));
    if (read?.kind !== 'exact') return no('Số tiền chưa rõ. Ví dụ: 250k, 1tr5.', 422);
    if (read.amount > e.now.amount) return no(`Khoản này chỉ có ${e.now.amount.toLocaleString('vi-VN')}đ.`, 422);
    // Bằng cả khoản thì không giữ số riêng: sửa tiền của khoản là số nợ theo luôn.
    owed = read.amount === e.now.amount ? null : read.amount;
  }
  await db.prepare(
    `INSERT INTO owe (entry_id, who, amount, refund_id, marked_at) VALUES (?, ?, ?, NULL, ?)
     ON CONFLICT (entry_id) DO UPDATE SET who = excluded.who, amount = excluded.amount`,
  ).bind(id, name, owed, Date.now()).run();
  return null;
}

/** Người ta đã trả: thêm khoản tiền hoàn vào Thu nhập, ngày hôm nay. `tell` = báo tin rồi chuyển vào Excel. */
export async function payOwe(
  env: Env, chatId: number, id: string,
): Promise<Failure | { tell: (() => Promise<void>) | null }> {
  const e = await entryHistory(env.DB, id);
  const mark = await markOf(env.DB, id);
  const owe = e && show(e, mark).owe;
  if (!owe) return no('Khoản này không còn đánh dấu nợ. Bạn tải lại trang giúp.', 409);
  if (owe.paid) return { tell: null };
  const date = vnToday(Date.now());
  if (!hasWorkbook(env, date.y)) return no(missingWorkbookText(date.y), 422);
  const r = await acceptEntry(env, chatId, {
    category: 'income', description: `tiền hoàn${owe.who && ` ${owe.who}`}: ${e.now.description}`, amount: owe.amount, source: null, date,
  // Mã theo lần đánh dấu và lần trả trước: bấm hai lần, hay bấm trên hai máy, vẫn chỉ ra một dòng.
  }, `tra-no:${id}:${mark!.marked_at}:${mark!.refund_id ?? ''}`, undefined, undefined,
  // Cùng batch với khoản tiền hoàn: không có lúc nào tiền đã vào sổ mà khoản vẫn báo đang nợ.
  (refundId) => env.DB.prepare('UPDATE owe SET refund_id = ?, amount = ? WHERE entry_id = ?').bind(refundId, owe.amount, id));
  if (r.status === 'lost') return no('Chưa ghi được tiền hoàn. Bạn thử lại giúp.', 503);
  return { tell: r.status === 'saved' ? r.tell : null };
}

/** Bấm nhầm "Đã trả": hoàn tác khoản tiền hoàn, nợ mở lại. */
export async function unpayOwe(env: Env, id: string): Promise<Failure | null> {
  const mark = await markOf(env.DB, id);
  if (!mark?.paid) return null;
  const refund = await entryHistory(env.DB, mark.refund_id!);
  const text = await undoEntry(env, refund!.chatId, refund!.id, WEB_WAIT_MS);
  return (await markOf(env.DB, id))?.paid ? no(text, 409) : null;
}
