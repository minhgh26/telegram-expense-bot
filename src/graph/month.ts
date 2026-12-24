import {
  CATEGORIES, DEFERRED_SOURCES, type DeferredSource, isDeferredSource,
} from '../config';
import {
  LABEL_COL, SPEND_BLOCKS, type SheetData, TOTAL_LABEL, VALUE_COL, cellAt, colOffset, num, text,
} from './sheet';

/** Chi theo nhóm và tổng chi — hai vế của một phép so sánh. */
export interface Spending {
  /** Nhãn nhóm chi → số tiền */
  byCategory: Map<string, number>;
  total: number;
}

export interface MonthSummary extends Spending {
  /** Các dòng của bảng tổng hợp M:O, đúng thứ tự trên sheet, không gồm Tổng chi và Thu nhập */
  rows: [label: string, amount: number][];
  income: number;
  /** Chỉ những nguồn có khoản trong tháng, theo thứ tự của DEFERRED_SOURCES */
  bySource: [DeferredSource, number][];
}

const LABELS = new Set<string>(Object.values(CATEGORIES).map((c) => c.label));
const SPEND_LABELS = new Set<string>(
  Object.values(CATEGORIES).filter((c) => c.spend).map((c) => c.label),
);

const SOURCE_PREFIX = /^\[(\w+)\]/;
const TABLE_TOTAL = /^tổng cộng$/i;

const add = <K>(map: Map<K, number>, key: K, amount: number) =>
  map.set(key, (map.get(key) ?? 0) + amount);

interface SpendRow { category: string | null; description: string; date: number | null; amount: number }

/**
 * Mọi khoản chi trên sheet, kèm nhóm. Các bảng nhóm xếp chồng nhau trong một khối cột;
 * nhóm của dòng là ô tiêu đề (đúng nhãn nhóm, không có số tiền) gần nhất phía trên nó.
 */
function spendRows(sheet: SheetData): SpendRow[] {
  const off = colOffset(sheet.address);
  const rows: SpendRow[] = [];
  for (const c of SPEND_BLOCKS) {
    let category: string | null = null;
    for (const row of sheet.values) {
      const description = text(cellAt(row, c, off));
      const amount = num(cellAt(row, c + 2, off));
      if (amount === null) {
        if (SPEND_LABELS.has(description)) category = description;
        continue;
      }
      // Dòng tổng của bảng nhóm không phải một khoản.
      if (TABLE_TOTAL.test(description)) continue;
      rows.push({ category, description, date: num(cellAt(row, c + 1, off)), amount });
    }
  }
  return rows;
}

/** Tổng cả tháng, lấy từ bảng tổng hợp M:O; riêng tổng theo nguồn cộng từ tiền tố trong mô tả. */
export function summarizeMonth(sheet: SheetData): MonthSummary {
  const off = colOffset(sheet.address);
  const rows: [string, number][] = [];
  const byCategory = new Map<string, number>();
  let total = 0;
  let income = 0;

  for (const row of sheet.values) {
    const label = text(cellAt(row, LABEL_COL, off));
    const v = num(cellAt(row, VALUE_COL, off));
    if (!label || v === null) continue;
    if (label === TOTAL_LABEL) { total = v; continue; }
    if (label === CATEGORIES.income.label) { income = v; continue; }
    if (!LABELS.has(label)) continue;
    rows.push([label, v]);
    if (SPEND_LABELS.has(label)) byCategory.set(label, v);
  }

  const sources = new Map<DeferredSource, number>();
  for (const r of spendRows(sheet)) {
    const token = SOURCE_PREFIX.exec(r.description)?.[1]?.toLowerCase();
    if (token && isDeferredSource(token)) add(sources, token, r.amount);
  }
  const bySource = (Object.keys(DEFERRED_SOURCES) as DeferredSource[])
    .filter((s) => sources.has(s))
    .map((s): [DeferredSource, number] => [s, sources.get(s)!]);

  return { rows, byCategory, total, income, bySource };
}

/**
 * Chi tính đến hết ngày `lastSerial`, cộng từ từng khoản. Khoản thiếu ngày không biết nằm
 * trước hay sau mốc đó nên không được cộng; tổng của chúng trả riêng ở `undated`.
 */
export function spendingUntil(
  sheet: SheetData, lastSerial: number,
): Spending & { undated: number } {
  const byCategory = new Map<string, number>();
  let total = 0;
  let undated = 0;
  for (const r of spendRows(sheet)) {
    if (r.date === null) { undated += r.amount; continue; }
    if (r.date > lastSerial) continue;
    total += r.amount;
    if (r.category) add(byCategory, r.category, r.amount);
  }
  return { byCategory, total, undated };
}
