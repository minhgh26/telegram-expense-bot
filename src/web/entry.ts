import { CATEGORIES, type CategoryKey, type DeferredSource, isCategory, isDeferredSource } from '../config';
import type { Env } from '../env';
import { sha256Base64Url } from '../graph/pkce';
import { hasWorkbook, missingWorkbookText } from '../graph/workbook-year';
import type { ExactEntry } from '../handlers/write';
import { ensureLedger } from '../ledger';
import { type Amount, parseAmount } from '../parse/amount';
import { type VNDate, deaccent, toExcelSerial, vnToday } from '../parse/date';
import { DEFERRED_ALLOWED, expandShortcodes, parseMessage } from '../parse/message';
import type { NoteConfig } from '../note';
import { ensureQueueTables } from '../queue';

export const MAX_DESCRIPTION = 120;
const MAX_AMOUNT = 100_000_000_000;
export const ENTRY_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** Excel hiểu ô bắt đầu bằng các ký tự này là công thức (hoặc nuốt mất dấu nháy đầu). */
export const FORMULA = /^[=+\-@']/;

export type EntryInput =
  | { ok: true; id: string; entry: ExactEntry }
  /** Số trần 1000–9999: hỏi lại, không đoán — cùng luật với tin nhắn Telegram. */
  | { ok: false; choices: [number, number] }
  | { ok: false; error: string };

export function parseIsoDate(s: string): VNDate | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const probe = new Date(Date.UTC(y, mo - 1, d));
  return probe.getUTCFullYear() === y && probe.getUTCMonth() + 1 === mo && probe.getUTCDate() === d
    ? { y, m: mo, d } : null;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

const MAX_TEXT = 200;
/** Tin gõ lúc mất mạng được gửi muộn: "hôm nay" vẫn là ngày lúc gõ, lâu nhất chừng này. */
const MAX_LATE = 7 * 86_400_000;
const isoDate = ({ y, m, d }: VNDate) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

/** Tin gõ ở ô chat, bỏ ký tự ẩn và khoảng trắng thừa. */
export const cleanText = (v: unknown): string => str(v).normalize('NFC').replace(/[\p{C}\s]+/gu, ' ').trim();

/**
 * Tin gõ ở ô chat của trang → các trường như khi chọn từng ô, để cả hai đi qua cùng một lượt kiểm. Đọc bằng chính
 * `parseMessage` của Telegram. `amount` dạng số là câu trả lời khi bị hỏi lại, nên chỉ nhận đúng một trong hai số đã hỏi.
 */
function readText(env: Env, body: Record<string, unknown>): Record<string, unknown> | string {
  const text = cleanText(body.text);
  if (text.length > MAX_TEXT) return `Tin dài quá ${MAX_TEXT} ký tự.`;
  const cmd = /^\/([^\s@]*)/.exec(text)?.[1]?.toLowerCase();
  if (cmd === undefined) return 'Tin phải bắt đầu bằng tên nhóm, ví dụ: /food ăn trưa 40k';
  if (!isCategory(cmd)) return `Ở đây chỉ ghi khoản, không có nhóm /${cmd}. Các lệnh khác bạn gõ trong Telegram.`;

  const now = Date.now();
  const at = typeof body.at === 'number' && body.at <= now && now - body.at < MAX_LATE ? body.at : now;
  // Mã viết tắt để `readEntry` bung.
  const parsed = parseMessage(text, at, {}, (year) => hasWorkbook(env, year));
  if (!parsed.ok) return parsed.error;
  const { category, description, source, date, amount } = parsed.entry;
  return {
    id: body.id, category, description, source, date: isoDate(date),
    amount: amount.kind === 'exact' ? amount.amount
      : body.amount === amount.low || body.amount === amount.high ? body.amount : String(amount.low),
  };
}

/** Kiểm từng trường của một khoản gửi từ trang web. Không tin gì phía trình duyệt. */
export function readEntry(env: Env, sent: Record<string, unknown>, note: NoteConfig): EntryInput {
  const fail = (error: string): EntryInput => ({ ok: false, error });

  const body = typeof sent.text === 'string' ? readText(env, sent) : sent;
  if (typeof body === 'string') return fail(body);

  const id = str(body.id);
  if (!ENTRY_ID.test(id)) return fail('Yêu cầu không hợp lệ.');

  const category = str(body.category);
  if (!isCategory(category)) return fail('Chọn một nhóm.');

  const source = body.source === null ? null : str(body.source);
  if (source !== null && !isDeferredSource(source)) return fail('Thẻ hoặc ví không hợp lệ.');
  if (source && !DEFERRED_ALLOWED.has(category)) {
    return fail(`Không trả ${CATEGORIES[category].label} bằng thẻ hay ví trả sau.`);
  }

  const date = parseIsoDate(str(body.date));
  if (!date) return fail('Ngày không hợp lệ.');
  if (!hasWorkbook(env, date.y)) return fail(missingWorkbookText(date.y));

  const typed = str(body.description).normalize('NFC')
    .replace(/[\p{C}\s]+/gu, ' ').trim();
  if (!typed) return fail('Thiếu mô tả.');
  if (typed.length > MAX_DESCRIPTION) return fail(`Mô tả dài quá ${MAX_DESCRIPTION} ký tự.`);
  const description = expandShortcodes(typed, note.shortcodes);
  if (FORMULA.test(typed) || FORMULA.test(description)) {
    return fail("Mô tả không được bắt đầu bằng = + - @ '");
  }

  // Số = đúng bấy nhiêu đồng (nút có sẵn số tiền); chữ = người dùng gõ, theo luật của tin nhắn.
  const amount: Amount | null = typeof body.amount === 'number'
    ? (body.amount > 0 ? { kind: 'exact', amount: body.amount } : null)
    : parseAmount(str(body.amount).replace(/\s/g, '').slice(0, 20));
  if (!amount) return fail('Số tiền chưa đúng. Ví dụ: 40, 40k, 1tr5.');
  if (amount.kind === 'ambiguous') return { ok: false, choices: [amount.low, amount.high] };
  if (!Number.isSafeInteger(amount.amount) || amount.amount > MAX_AMOUNT) {
    return fail('Số tiền quá lớn.');
  }

  return {
    ok: true, id,
    entry: {
      category, description, date, source, amount: amount.amount,
      ...(note.unavailable ? { unexpanded: true } : {}),
    },
  };
}

export interface Frequent {
  /** Băm từ nhóm, nguồn, mô tả và số tiền: cùng một khoản thì luôn cùng id. */
  id: string;
  category: CategoryKey; description: string; amount: number; source: DeferredSource | null;
}

const FREQUENT_DAYS = 90;
/** Số khoản bot tự rút ra, và số khoản người dùng được tự thêm. */
const FREQUENT_MAX = 6;
const OWN_MAX = 12;
const FREQUENT_ID = /^[\w-]{16}$/;
/** Luôn có mặt và đứng đầu khi người dùng chưa tự kéo thứ tự nào. */
const FIRST = 'ăn trưa';

/** Lưu thứ tự người dùng vừa kéo. `false` = danh sách id không hợp lệ. */
export async function saveOrder(db: D1Database, chatId: number, ids: unknown): Promise<boolean> {
  if (!Array.isArray(ids) || !ids.length || ids.length > FREQUENT_MAX + OWN_MAX
    || !ids.every((id) => typeof id === 'string' && FREQUENT_ID.test(id))) return false;
  await db.prepare(
    `INSERT INTO web_order (chat_id, ids) VALUES (?, ?)
     ON CONFLICT(chat_id) DO UPDATE SET ids = excluded.ids`,
  ).bind(chatId, JSON.stringify(ids)).run();
  return true;
}

type Quick = Omit<Frequent, 'id'>;
const quickKey = (f: Quick) => JSON.stringify([f.category, f.source, f.description.toLowerCase(), f.amount]);
const quickId = async (key: string) => (await sha256Base64Url(key)).slice(0, 16);

/** Bỏ nhãn nguồn trả sau ở đầu ô mô tả: "[hsbc] ăn trưa" → "ăn trưa". */
export const withoutSource = (description: string): string => {
  const m = /^\[(\w+)\]\s*(.*)$/s.exec(description);
  return (m && isDeferredSource(m[1]!.toLowerCase()) ? m[2]! : description).trim();
};

interface LoggedRow { table_name: string; description: string | null; amount: number | null; n: number }

/** Một dòng nhật ký ghi → khoản, `null` nếu dòng không đủ hoặc là của thứ khác. */
function loggedEntry(r: LoggedRow): Quick | null {
  // "food_12" → "food": cùng một khoản ở các tháng khác nhau thì gộp lại.
  const category = r.table_name.replace(/_\d+$/, '');
  const m = /^(?:\[(\w+)\]\s*)?(.*)$/s.exec(r.description ?? '')!;
  const token = m[1]?.toLowerCase();
  const source = token && isDeferredSource(token) ? token : null;
  const description = m[2]!.trim();
  if (!isCategory(category) || !description || !r.amount || (token && !source)) return null;
  return { category, description, amount: r.amount, source };
}

const DAY_MS = 86_400_000;
const HABIT_DAYS = 365;

const HABIT_ROWS = 3000;

/** Chữ để so mô tả: nội dung chuyển khoản thường không dấu, nên "an trua" cũng là "ăn trưa". */
export const plainText = (description: string): string => deaccent(description).replace(/\s+/g, ' ').trim();

export interface Habit { description: string; category: CategoryKey }

interface HabitRow { category: string; description: string; at: number; fixed_at: number | null }

/**
 * Mỗi mô tả đang có trong sổ một năm qua (khoá: `plainText`) → nhóm nên chọn cho nó. Đọc bản chép của Excel chứ không
 * đọc `write_log`, vì chỉ bản chép theo kịp khoản đã đổi nhóm, hoàn tác hay sửa tay.
 *
 * Nhóm hay dùng nhất thắng. Người dùng từng đổi nhóm của mô tả này (nút dưới tin, trang web, Excel, hay nhóm AI chọn
 * cho ảnh) thì các khoản trước lần đổi đó không tính nữa: sửa một lần là đủ, không phải sửa cho tới khi quá bán.
 * Mô tả từng được sửa đứng trước, rồi tới mô tả ghi nhiều lần nhất.
 */
export async function categoryHabits(db: D1Database): Promise<Map<string, Habit>> {
  await ensureLedger(db);
  await ensureQueueTables(db);
  const today = toExcelSerial(vnToday(Date.now()));
  const { results } = await db.prepare(
    `SELECT x.category, x.description,
            MAX(COALESCE(MAX(e.created_at), 0), (x.serial - ?1) * 86400000 + ?2) AS at,
            MAX(CASE WHEN e.action = 'category' OR (e.action = 'received' AND e.detail->>'$.fixed')
                  OR (e.action IN ('reverted', 'excel_edited') AND e.detail->>'$.from.category' <> e.detail->>'$.to.category')
                THEN e.created_at END) AS fixed_at
       FROM expense x LEFT JOIN entry_event e ON e.entry_id = x.entry_id
      WHERE x.serial > ?1 - ?3 AND x.serial < ?1 + 1
      GROUP BY x.entry_id ORDER BY x.serial DESC LIMIT ?4`,
  ).bind(today, Date.now() - DAY_MS, HABIT_DAYS, HABIT_ROWS).all<HabitRow>();

  const groups = new Map<string, (Habit & { at: number; fixedAt: number })[]>();
  for (const r of results) {
    const description = withoutSource(r.description);
    const key = plainText(description);
    if (!isCategory(r.category) || !key) continue;
    const row = { description, category: r.category, at: r.at, fixedAt: r.fixed_at ?? 0 };
    const group = groups.get(key);
    if (group) group.push(row); else groups.set(key, [row]);
  }
  const habits = [...groups].map(([key, rows]) => {
    const fixedAt = Math.max(...rows.map((r) => r.fixedAt));
    const votes = new Map<CategoryKey, number>();
    // Bằng phiếu thì nhóm gặp trước thắng: nhóm vừa được sửa, rồi nhóm mới dùng gần nhất.
    const counted = rows.filter((r) => r.at >= fixedAt).sort((a, b) => b.fixedAt - a.fixedAt || b.at - a.at);
    for (const { category } of counted) votes.set(category, (votes.get(category) ?? 0) + 1);
    const category = [...votes].sort((a, b) => b[1] - a[1])[0]![0];
    return { key, habit: { description: counted[0]!.description, category }, fixedAt, n: rows.length };
  });
  habits.sort((a, b) => b.fixedAt - a.fixedAt || b.n - a.n);
  return new Map(habits.map(({ key, habit }) => [key, habit]));
}

const TOP_CATEGORIES = 3;
/** Ba nhóm ghi nhiều lần nhất trong 90 ngày. Mới dùng, chưa đủ ba thì lấy thêm theo thứ tự quen. */
export async function topCategories(db: D1Database): Promise<CategoryKey[]> {
  const { results } = await db.prepare(
    'SELECT table_name, COUNT(*) AS n FROM write_log WHERE created_at > ? GROUP BY table_name',
  ).bind(Date.now() - FREQUENT_DAYS * 86_400_000).all<{ table_name: string; n: number }>();
  const counts = new Map<CategoryKey, number>([['food', 0], ['eat_out', 0], ['force', 0]]);
  for (const r of results) {
    const category = r.table_name.replace(/_\d+$/, '');
    if (isCategory(category)) counts.set(category, (counts.get(category) ?? 0) + r.n);
  }
  return [...counts].sort((a, b) => b[1] - a[1]).slice(0, TOP_CATEGORIES).map(([c]) => c);
}

/** Thêm một khoản vào hàng ghi nhanh. Khoản từng bị xoá thì hiện lại. */
export async function addQuick(
  db: D1Database, chatId: number, { category, source, description, amount }: ExactEntry,
): Promise<{ id: string; status: 'added' | 'exists' } | 'full'> {
  const f: Quick = { category, source, description, amount };
  const id = await quickId(quickKey(f));
  if ((await frequentEntries(db, chatId)).some((q) => q.id === id)) return { id, status: 'exists' };
  const own = await db.prepare(
    'SELECT COUNT(*) AS n FROM web_quick WHERE chat_id = ? AND hidden = 0 AND entry IS NOT NULL',
  ).bind(chatId).first<{ n: number }>();
  if (own!.n >= OWN_MAX) return 'full';
  await db.prepare(
    `INSERT INTO web_quick (chat_id, id, entry, hidden) VALUES (?, ?, ?, 0)
     ON CONFLICT(chat_id, id) DO UPDATE SET entry = excluded.entry, hidden = 0`,
  ).bind(chatId, id, JSON.stringify(f)).run();
  return { id, status: 'added' };
}

/** Xoá một khoản khỏi hàng ghi nhanh, hoặc lấy lại khoản vừa xoá. `false` = id không hợp lệ. */
export async function hideQuick(db: D1Database, chatId: number, id: unknown, undo: boolean): Promise<boolean> {
  if (typeof id !== 'string' || !FREQUENT_ID.test(id)) return false;
  if (undo) {
    await db.prepare('UPDATE web_quick SET hidden = 0 WHERE chat_id = ? AND id = ?').bind(chatId, id).run();
  } else if ((await frequentEntries(db, chatId)).some((f) => f.id === id)) {
    // Chỉ nhận khoản đang hiện, để bảng không phình ra vì id bịa.
    await db.prepare(
      `INSERT INTO web_quick (chat_id, id, entry, hidden) VALUES (?, ?, NULL, 1)
       ON CONFLICT(chat_id, id) DO UPDATE SET hidden = 1`,
    ).bind(chatId, id).run();
  }
  return true;
}

/**
 * Các khoản tự thêm, cùng các khoản đã ghi giống hệt nhau từ 2 lần trong 90 ngày, đọc từ nhật ký ghi ở D1. Xếp theo thứ tự
 * người dùng đã kéo; khoản chưa có trong thứ tự đó đứng sau, nhiều lần nhất trước, tự thêm sau cùng.
 * Xoá một khoản thì hàng ngắn lại, không có khoản khác thế chỗ.
 */
export async function frequentEntries(db: D1Database, chatId: number): Promise<Frequent[]> {
  const { results } = await db.prepare(
    `SELECT table_name, description, amount, COUNT(*) AS n FROM write_log
      WHERE created_at > ? GROUP BY table_name, description, amount ORDER BY n DESC LIMIT 300`,
  ).bind(Date.now() - FREQUENT_DAYS * 86_400_000)
    .all<LoggedRow>();

  const merged = new Map<string, Quick & { n: number }>();
  for (const r of results) {
    const f = loggedEntry(r);
    if (!f) continue;
    const key = quickKey(f);
    const seen = merged.get(key);
    if (seen) seen.n += r.n;
    else merged.set(key, { ...f, n: r.n });
  }
  const first = (f: { description: string }) => Number(f.description.toLowerCase() === FIRST);
  const top = [...merged].filter(([, f]) => f.n > 1)
    .sort(([, a], [, b]) => first(b) - first(a) || b.n - a.n).slice(0, FREQUENT_MAX);
  const auto = await Promise.all(top.map(async ([key, { n: _n, ...f }]) => ({ id: await quickId(key), ...f })));

  const { results: own } = await db.prepare(
    'SELECT id, entry, hidden FROM web_quick WHERE chat_id = ? ORDER BY rowid',
  ).bind(chatId).all<{ id: string; entry: string | null; hidden: number }>();
  const hidden = new Set(own.filter((q) => q.hidden).map((q) => q.id));
  const list: Frequent[] = auto.filter((f) => !hidden.has(f.id));
  for (const q of own) {
    if (q.entry && !q.hidden && !list.some((f) => f.id === q.id)) list.push({ id: q.id, ...JSON.parse(q.entry) as Quick });
  }

  const saved = await db.prepare('SELECT ids FROM web_order WHERE chat_id = ?')
    .bind(chatId).first<{ ids: string }>();
  const order: string[] = saved ? JSON.parse(saved.ids) : [];
  const place = (f: Frequent) => (order.includes(f.id) ? order.indexOf(f.id) : order.length);
  return list.sort((a, b) => place(a) - place(b));
}
