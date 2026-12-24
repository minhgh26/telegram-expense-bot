import { SPEND_BLOCKS, type SheetData, cellAt, colOffset, num } from './sheet';
import { readSummary } from './summary';

export interface Totals {
  /** Tổng nhóm trong tháng của khoản, đã gồm khoản vừa ghi */
  categoryMonth: number;
  /** Tổng chi của `daySerial` (không gồm thu nhập / đầu tư / tiết kiệm), đã gồm khoản vừa ghi nếu là khoản chi */
  today: number;
  /** Tổng chi cả tháng của khoản, đã gồm khoản vừa ghi nếu là khoản chi */
  monthSpend: number;
}

/** Khoản vừa ghi: sheet đã đọc chưa có nó nên phải tự cộng vào. */
export interface Written {
  amount: number;
  /** Khoản chi thì cộng vào cả ba tổng; thu nhập / đầu tư / tiết kiệm chỉ cộng vào tổng nhóm. */
  spend: boolean;
}

/**
 * Tổng chi của một ngày trên sheet đã đọc: cộng số tiền của mọi dòng trong các
 * khối chi tiêu (không gồm thu nhập / đầu tư / tiết kiệm) có ngày bằng `daySerial`.
 */
export function sumDay(sheet: SheetData, daySerial: number): number {
  const off = colOffset(sheet.address);
  let total = 0;
  for (const row of sheet.values) {
    for (const c of SPEND_BLOCKS) {
      const date = num(cellAt(row, c + 1, off));
      const amount = num(cellAt(row, c + 2, off));
      if (date === daySerial && amount !== null) total += amount;
    }
  }
  return total;
}

/**
 * Ba tổng sau khi cộng khoản vừa ghi. Hàm thuần trên sheet đã đọc TRƯỚC khi ghi.
 * Khoản không phải chi chỉ cộng vào `categoryMonth`; hai tổng chi giữ đúng số trước khi ghi.
 */
export function computeTotals(
  sheet: SheetData, categoryLabel: string, daySerial: number, written: Written,
): Totals {
  const { spend, others, total: monthSpend } = readSummary(sheet);
  const categoryMonth = [...spend, ...others].find(([label]) => label === categoryLabel)?.[1] ?? 0;

  const add = written.spend ? written.amount : 0;
  return {
    categoryMonth: categoryMonth + written.amount,
    today: sumDay(sheet, daySerial) + add,
    monthSpend: monthSpend + add,
  };
}
