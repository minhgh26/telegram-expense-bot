import {
  CATEGORIES, DEFERRED_SOURCES, type DeferredSource, isDeferredSource,
} from '../config';
import { SPEND_BLOCKS, type SheetData, cellAt, colOffset, num, text } from './sheet';
import { readSummary, resolveSpendNames } from './summary';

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

const SOURCE_PREFIX = /^\[(\w+)\]/;
const TABLE_TOTAL = /^tổng cộng$/i;

const add = <K>(map: Map<K, number>, key: K, amount: number) =>
  map.set(key, (map.get(key) ?? 0) + amount);

export interface SpendRow { category: string | null; description: string; date: number | null; amount: number }

/**
 * Mọi khoản chi trên sheet, kèm nhóm. Các bảng nhóm xếp chồng nhau trong một khối cột: tên
 * nhóm là ô chữ đứng ngay trên dòng tiêu đề cột ("Mô tả", "Ngày", "số tiền").
 */
export function spendRows(sheet: SheetData): SpendRow[] {
  const off = colOffset(sheet.address);
  const rows: SpendRow[] = [];
  const titles: string[] = [];
  for (const c of SPEND_BLOCKS) {
    let lastText = '';
    let category: string | null = null;
    for (const row of sheet.values) {
      const description = text(cellAt(row, c, off));
      const dateCell = cellAt(row, c + 1, off);
      const amountCell = cellAt(row, c + 2, off);
      const amount = num(amountCell);
      if (amount === null) {
        if (text(dateCell) && text(amountCell)) {
          category = lastText;
          titles.push(lastText);
        } else if (description) {
          lastText = description;
        }
        continue;
      }
      // Dòng tổng của bảng nhóm không phải một khoản.
      if (TABLE_TOTAL.test(description)) continue;
      rows.push({ category, description, date: num(dateCell), amount });
    }
  }
  const names = resolveSpendNames(titles);
  const nameOf = new Map(titles.map((t, i) => [t, names[i]!]));
  return rows.map((r) => ({
    ...r, category: r.category === null ? null : nameOf.get(r.category)!,
  }));
}

/** Nguồn trả sau của một khoản, đọc từ tiền tố trong mô tả. */
function sourceOf(r: SpendRow): DeferredSource | null {
  const token = SOURCE_PREFIX.exec(r.description)?.[1]?.toLowerCase();
  return token && isDeferredSource(token) ? token : null;
}

/** Tổng cả tháng, lấy từ bảng tổng hợp M:O; riêng tổng theo nguồn cộng từ tiền tố trong mô tả. */
export function summarizeMonth(sheet: SheetData): MonthSummary {
  const { spend, total, others } = readSummary(sheet);
  const income = CATEGORIES.income.label;

  const sources = new Map<DeferredSource, number>();
  for (const r of spendRows(sheet)) {
    const source = sourceOf(r);
    if (source) add(sources, source, r.amount);
  }
  const bySource = (Object.keys(DEFERRED_SOURCES) as DeferredSource[])
    .filter((s) => sources.has(s))
    .map((s): [DeferredSource, number] => [s, sources.get(s)!]);

  return {
    rows: [...spend, ...others.filter(([label]) => label !== income)],
    byCategory: new Map(spend),
    total,
    income: others.find(([label]) => label === income)?.[1] ?? 0,
    bySource,
  };
}

export interface DeferredSpending {
  amount: number;
  count: number;
  /** Tổng các khoản của nguồn này thiếu ngày: không biết thuộc kỳ nào nên không nằm trong `amount` */
  undated: number;
}

/** Các khoản trả bằng `source` có ngày trong khoảng [first, last] trên một sheet tháng. */
export function deferredSpending(
  sheet: SheetData, source: DeferredSource, first: number, last: number,
): DeferredSpending {
  const sum: DeferredSpending = { amount: 0, count: 0, undated: 0 };
  for (const r of spendRows(sheet)) {
    if (sourceOf(r) !== source) continue;
    if (r.date === null) sum.undated += r.amount;
    else if (r.date >= first && r.date <= last) { sum.amount += r.amount; sum.count += 1; }
  }
  return sum;
}

/**
 * Chi tính đến hết ngày `lastSerial`, cộng từ từng khoản. Khoản thiếu ngày không biết nằm
 * trước hay sau mốc đó nên không được cộng; tổng của chúng trả riêng ở `undated`.
 *
 * `reliable` = cộng cả tháng theo cách này ra đúng số của từng nhóm trong bảng tổng hợp.
 * Không khớp thì đừng hiện chênh lệch theo nhóm: tiền có thể đang bị xếp nhầm nhóm.
 */
export function spendingUntil(
  sheet: SheetData, lastSerial: number,
): Spending & { undated: number; reliable: boolean } {
  const byCategory = new Map<string, number>();
  const wholeMonth = new Map<string, number>();
  let total = 0;
  let undated = 0;
  for (const r of spendRows(sheet)) {
    const category = r.category ?? '';
    add(wholeMonth, category, r.amount);
    if (r.date === null) { undated += r.amount; continue; }
    if (r.date > lastSerial) continue;
    total += r.amount;
    add(byCategory, category, r.amount);
  }
  const expected = new Map(readSummary(sheet).spend);
  const reliable = [...new Set([...wholeMonth.keys(), ...expected.keys()])].every((label) =>
    Math.abs((wholeMonth.get(label) ?? 0) - (expected.get(label) ?? 0)) < 1);
  return { byCategory, total, undated, reliable };
}
