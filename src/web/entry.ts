import { CATEGORIES, type CategoryKey, type DeferredSource, isCategory, isDeferredSource } from '../config';
import type { Env } from '../env';
import { sha256Base64Url } from '../graph/pkce';
import { hasWorkbook, missingWorkbookText } from '../graph/workbook-year';
import type { ExactEntry } from '../handlers/write';
import { type Amount, parseAmount } from '../parse/amount';
import type { VNDate } from '../parse/date';
import { DEFERRED_ALLOWED, expandShortcodes } from '../parse/message';
import type { NoteConfig } from '../note';

const MAX_DESCRIPTION = 120;
const MAX_AMOUNT = 100_000_000_000;
export const ENTRY_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** Excel hiểu ô bắt đầu bằng các ký tự này là công thức (hoặc nuốt mất dấu nháy đầu). */
const FORMULA = /^[=+\-@']/;

export type EntryInput =
  | { ok: true; id: string; entry: ExactEntry }
  /** Số trần 1000–9999: hỏi lại, không đoán — cùng luật với tin nhắn Telegram. */
  | { ok: false; choices: [number, number] }
  | { ok: false; error: string };

function parseIsoDate(s: string): VNDate | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const probe = new Date(Date.UTC(y, mo - 1, d));
  return probe.getUTCFullYear() === y && probe.getUTCMonth() + 1 === mo && probe.getUTCDate() === d
    ? { y, m: mo, d } : null;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** Kiểm từng trường của một khoản gửi từ trang web. Không tin gì phía trình duyệt. */
export function readEntry(env: Env, body: Record<string, unknown>, note: NoteConfig): EntryInput {
  const fail = (error: string): EntryInput => ({ ok: false, error });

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
const FREQUENT_MAX = 6;
const FREQUENT_ID = /^[\w-]{16}$/;
/** Luôn có mặt và đứng đầu khi người dùng chưa tự kéo thứ tự nào. */
const FIRST = 'ăn trưa';

/** Lưu thứ tự người dùng vừa kéo. `false` = danh sách id không hợp lệ. */
export async function saveOrder(db: D1Database, chatId: number, ids: unknown): Promise<boolean> {
  if (!Array.isArray(ids) || !ids.length || ids.length > FREQUENT_MAX
    || !ids.every((id) => typeof id === 'string' && FREQUENT_ID.test(id))) return false;
  await db.prepare(
    `INSERT INTO web_order (chat_id, ids) VALUES (?, ?)
     ON CONFLICT(chat_id) DO UPDATE SET ids = excluded.ids`,
  ).bind(chatId, JSON.stringify(ids)).run();
  return true;
}

/**
 * Các khoản đã ghi giống hệt nhau từ 2 lần trong 90 ngày, đọc từ nhật ký ghi ở D1. Xếp theo thứ tự
 * người dùng đã kéo; khoản chưa có trong thứ tự đó đứng sau, nhiều lần nhất trước.
 */
export async function frequentEntries(db: D1Database, chatId: number): Promise<Frequent[]> {
  const { results } = await db.prepare(
    `SELECT table_name, description, amount, COUNT(*) AS n FROM write_log
      WHERE created_at > ? GROUP BY table_name, description, amount ORDER BY n DESC LIMIT 300`,
  ).bind(Date.now() - FREQUENT_DAYS * 86_400_000)
    .all<{ table_name: string; description: string | null; amount: number | null; n: number }>();

  const merged = new Map<string, Omit<Frequent, 'id'> & { n: number }>();
  for (const r of results) {
    // "food_12" → "food": cùng một khoản ở các tháng khác nhau thì gộp lại.
    const category = r.table_name.replace(/_\d+$/, '');
    const m = /^(?:\[(\w+)\]\s*)?(.*)$/s.exec(r.description ?? '')!;
    const token = m[1]?.toLowerCase();
    const source = token && isDeferredSource(token) ? token : null;
    const description = m[2]!.trim();
    if (!isCategory(category) || !description || !r.amount || (token && !source)) continue;
    const key = JSON.stringify([category, source, description.toLowerCase(), r.amount]);
    const seen = merged.get(key);
    if (seen) seen.n += r.n;
    else merged.set(key, { category, description, amount: r.amount, source, n: r.n });
  }
  const first = (f: { description: string }) => Number(f.description.toLowerCase() === FIRST);
  const top = [...merged].filter(([, f]) => f.n > 1)
    .sort(([, a], [, b]) => first(b) - first(a) || b.n - a.n).slice(0, FREQUENT_MAX);
  const list = await Promise.all(top.map(async ([key, { n: _n, ...f }]) =>
    ({ id: (await sha256Base64Url(key)).slice(0, 16), ...f })));

  const saved = await db.prepare('SELECT ids FROM web_order WHERE chat_id = ?')
    .bind(chatId).first<{ ids: string }>();
  const order: string[] = saved ? JSON.parse(saved.ids) : [];
  const place = (f: Frequent) => (order.includes(f.id) ? order.indexOf(f.id) : order.length);
  return list.sort((a, b) => place(a) - place(b));
}
