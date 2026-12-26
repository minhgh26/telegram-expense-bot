import { CATEGORIES, sheetName } from '../config';
import type { Env } from '../env';
import { addRow } from '../graph/month';
import { SPEND_BLOCKS, type RowValues, type SheetData, cellAt, colOffset } from '../graph/sheet';
import { addToSummary } from '../graph/summary';
import { readRange, readSheet } from '../graph/workbook';
import { readCopy } from '../ledger';
import { type Queued, listQueued } from '../queue';
import { buildRow } from './write';

/** Cột đầu của mọi khối khoản trên sheet: hai khối chi, rồi thu nhập / đầu tư / tiết kiệm (I:K). */
const BLOCKS = [...SPEND_BLOCKS, 8];

/** Số dòng trên sheet giống hệt ba ô này. Mô tả so dạng chữ vì Excel đổi "100" thành số. */
export function countRows(sheet: SheetData, [description, serial, amount]: RowValues): number {
  const off = colOffset(sheet.address);
  let n = 0;
  for (const row of sheet.values) {
    for (const c of BLOCKS) {
      if (cellAt(row, c + 1, off) === serial && cellAt(row, c + 2, off) === amount
        && String(cellAt(row, c, off)) === description) n += 1;
    }
  }
  return n;
}

/** Khoản đang chờ này đã có trong bản sheet vừa đọc chưa. */
function isIn(sheet: SheetData, { entry }: Queued, hasRows: boolean): boolean {
  if (entry.written) return true;
  if (entry.before === undefined) return false;
  // Chỉ đọc bảng tổng hợp thì không đếm được dòng: đang ghi dở mà chưa báo lỗi thì coi như đã vào.
  return hasRows ? countRows(sheet, buildRow(entry)) > entry.before : !entry.told;
}

/**
 * Sheet của một tháng, lấy từ bản chép trong D1 nên không phải chờ OneDrive; bản chép chưa có hoặc
 * quá cũ thì đọc thẳng Excel. CỘNG THÊM các khoản đã nhận mà chưa vào Excel: mọi con số người dùng xem
 * đều tính cả chúng. Không dùng cho lượt ghi, vốn cần đúng nội dung file.
 * `range`: phần cần tới nếu phải đọc Excel; bản chép luôn là cả sheet.
 */
export async function readMonthSheet(
  env: Env, y: number, m: number, range?: string,
): Promise<SheetData> {
  const pending = async () => (await listQueued(env.DB))
    .filter(({ entry: { date } }) => date.y === y && date.m === m);
  let hasRows = true;
  const read = async () => {
    const copy = await readCopy(env.DB, y, m).catch((err) => {
      console.error('chua doc duoc ban chep:', err);
      return null;
    });
    hasRows = copy !== null || !range;
    return copy ?? (range ? readRange(env, y, sheetName(m), range) : readSheet(env, y, sheetName(m)));
  };

  const before = await pending();
  let sheet = await read();
  let after = await pending();
  // Có khoản vừa đổi trạng thái giữa lúc đọc thì không biết sheet đã có nó chưa: đọc lại một lần.
  if (JSON.stringify(before) !== JSON.stringify(after)) {
    sheet = await read();
    after = await pending();
  }

  const missing = after.filter((q) => !isIn(sheet, q, hasRows));
  if (!missing.length) return sheet;
  const full: SheetData = { ...sheet, values: sheet.values.map((row) => [...row]) };
  for (const { entry } of missing) {
    const { label, spend } = CATEGORIES[entry.category];
    addToSummary(full, label, entry.amount, spend);
    if (hasRows) addRow(full, label, buildRow(entry), spend);
  }
  return full;
}
