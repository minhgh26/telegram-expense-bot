import { type DeferredSource, isDeferredSource } from './config';
import type { RowValues } from './graph/sheet';
import { buildRow } from './handlers/write';
import { type EntryHistory, historiesOf } from './history';

/**
 * Khoản mà ngân hàng chưa bút toán khi chốt sao kê, nên nằm ở kỳ SAU kỳ chứa ngày tiêu. Mặc định khoản nào cũng đã
 * bút toán; chỉ khoản người dùng đánh dấu trên trang web mới có ở đây. Chỉ ảnh hưởng phần đến hạn, không đổi Excel.
 */
async function ensureTable(db: D1Database): Promise<void> {
  await db.prepare(
    'CREATE TABLE IF NOT EXISTS unposted (entry_id TEXT PRIMARY KEY, marked_at INTEGER NOT NULL)',
  ).run();
}

/** Đánh dấu được khi khoản còn trong sổ và trả bằng thẻ hay ví trả sau. */
export const canMark = (e: EntryHistory): boolean =>
  (e.status === 'waiting' || e.status === 'excel') && e.now.source !== null;

export async function setUnposted(db: D1Database, id: string, unposted: boolean): Promise<void> {
  await ensureTable(db);
  await (unposted
    ? db.prepare('INSERT OR IGNORE INTO unposted VALUES (?, ?)').bind(id, Date.now())
    : db.prepare('DELETE FROM unposted WHERE entry_id = ?').bind(id)).run();
}

/** D1 nhận tối đa 100 tham số một câu lệnh. Dấu cũ hơn thế thì kỳ của nó đã trả từ lâu. */
const MAX_MARKS = 90;

export async function unpostedIds(db: D1Database): Promise<Set<string>> {
  await ensureTable(db);
  const { results } = await db.prepare('SELECT entry_id FROM unposted ORDER BY marked_at DESC LIMIT ?')
    .bind(MAX_MARKS).all<{ entry_id: string }>();
  return new Set(results.map((r) => r.entry_id));
}

export interface UnpostedRow { source: DeferredSource; values: RowValues }

/** Các khoản đang đánh dấu, theo nội dung hiện giờ: sửa tiền, đổi thẻ hay hoàn tác đều theo. */
export async function listUnposted(db: D1Database): Promise<UnpostedRow[]> {
  const ids = [...await unpostedIds(db)];
  return [...(await historiesOf(db, ids)).values()].flatMap((e) => {
    const { source } = e.now;
    return canMark(e) && source && isDeferredSource(source) ? [{ source, values: buildRow(e.now) }] : [];
  });
}
