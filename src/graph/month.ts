import {
  CATEGORIES, DEFERRED_SOURCES, type DeferredSource, isDeferredSource,
} from '../config';
import {
  OTHER_BLOCK, type RowValues, SPEND_BLOCKS, type SheetData, cellAt, colOffset, num, text,
} from './sheet';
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

/** Mọi khoản chi trên sheet, kèm nhóm. */
export const spendRows = (sheet: SheetData): SpendRow[] =>
  blockRows(sheet, SPEND_BLOCKS, resolveSpendNames);

/** Mọi khoản thu nhập, đầu tư, tiết kiệm trên sheet, kèm nhóm. */
export const otherRows = (sheet: SheetData): SpendRow[] =>
  blockRows(sheet, [OTHER_BLOCK], (names) => names);

/**
 * Các khoản trong những khối cột `blocks`. Các bảng nhóm xếp chồng nhau trong một khối cột: tên
 * nhóm là ô chữ đứng ngay trên dòng tiêu đề cột ("Mô tả", "Ngày", "số tiền").
 */
function blockRows(
  sheet: SheetData, blocks: readonly number[], resolve: (names: string[]) => string[],
): SpendRow[] {
  const off = colOffset(sheet.address);
  const rows: SpendRow[] = [];
  const titles: string[] = [];
  for (const c of blocks) {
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
  const names = resolve(titles);
  const nameOf = new Map(titles.map((t, i) => [t, names[i]!]));
  return rows.map((r) => ({
    ...r, category: r.category === null ? null : nameOf.get(r.category)!,
  }));
}

/**
 * Thêm một khoản chưa có trong file vào bảng nhóm `label` của bản sheet đã đọc. Sửa thẳng vào `sheet`.
 * Chỉ đẩy ba ô của khối đó xuống, các khối bên cạnh đứng yên. Không thấy bảng nhóm thì thêm một bảng ở cuối.
 * `spend` false = nhóm thu nhập, đầu tư, tiết kiệm, nằm ở khối I:K.
 */
export function addRow(sheet: SheetData, label: string, values: RowValues, spend: boolean): void {
  const off = colOffset(sheet.address);
  const blocks: readonly number[] = spend ? SPEND_BLOCKS : [OTHER_BLOCK];
  const heads: { col: number; at: number; title: string }[] = [];
  for (const c of blocks) {
    let lastText = '';
    sheet.values.forEach((row, at) => {
      if (num(cellAt(row, c + 2, off)) !== null) return;
      const first = text(cellAt(row, c, off));
      if (text(cellAt(row, c + 1, off)) && text(cellAt(row, c + 2, off))) {
        heads.push({ col: c - off, at, title: lastText });
      } else if (first) lastText = first;
    });
  }
  // Vùng đã đọc có thể hẹp hơn khối cần chèn: `splice` quá cuối dòng sẽ đặt nhầm cột.
  const width = Math.max(blocks.at(-1)! - off + 3, ...sheet.values.map((r) => r.length));
  for (const row of sheet.values) while (row.length < width) row.push('');
  const blank = () => Array<unknown>(width).fill('');
  const titles = heads.map((h) => h.title);
  const names = spend ? resolveSpendNames(titles) : titles;
  let head = heads[names.indexOf(label)];
  if (!head) {
    head = { col: blocks[0]! - off, at: sheet.values.length + 1, title: label };
    sheet.values.push(blank(), blank());
    sheet.values[head.at - 1]!.splice(head.col, 1, label);
    sheet.values[head.at]!.splice(head.col, 3, 'Mô tả', 'Ngày', 'số tiền');
  }
  sheet.values.push(blank());
  for (let i = sheet.values.length - 1; i > head.at + 1; i--) {
    sheet.values[i]!.splice(head.col, 3, ...[0, 1, 2].map((k) => sheet.values[i - 1]![head.col + k] ?? ''));
  }
  sheet.values[head.at + 1]!.splice(head.col, 3, ...values);
}

/** Nguồn trả sau của một khoản, đọc từ tiền tố trong mô tả. */
export function sourceOf(r: SpendRow): DeferredSource | null {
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
