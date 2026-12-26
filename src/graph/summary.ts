import { CATEGORIES } from '../config';
import {
  LABEL_COL, type SheetData, TOTAL_LABEL, VALUE_COL, cellAt, colOffset, num, text,
} from './sheet';

const LABELS = new Set<string>(Object.values(CATEGORIES).map((c) => c.label));
export const SPEND_LABELS: readonly string[] =
  Object.values(CATEGORIES).filter((c) => c.spend).map((c) => c.label);

/**
 * Tên nhóm chi trên sheet → nhãn chuẩn trong CATEGORIES. Tên trên sheet do người dùng đặt nên
 * có thể không trùng từng chữ với nhãn chuẩn. Còn đúng MỘT tên lạ và đúng MỘT nhóm chưa thấy
 * thì tên lạ là nhóm đó; mơ hồ hơn thì giữ nguyên tên trên sheet, không đoán.
 */
export const resolveSpendNames = (names: string[]): string[] => resolveNames(names, SPEND_LABELS);

/** Như `resolveSpendNames`, với danh sách nhãn chuẩn tuỳ chọn. */
export function resolveNames(names: string[], labels: readonly string[]): string[] {
  const unknown = names.filter((n) => !labels.includes(n));
  const missing = labels.filter((l) => !names.includes(l));
  const only = unknown.length === 1 && missing.length === 1 ? missing[0]! : null;
  return names.map((n) => (labels.includes(n) ? n : only ?? (n || '(không tên)')));
}

export interface SummaryTable {
  /** Các nhóm chi: những dòng nằm trên dòng Tổng chi */
  spend: [label: string, amount: number][];
  total: number;
  /** Các nhóm khác (thu nhập, đầu tư, tiết kiệm) có mặt trong bảng */
  others: [label: string, amount: number][];
}

type Line = [label: string, amount: number, at: number];

/** Các dòng của bảng tổng hợp, nhãn nhóm chi đã chuẩn hoá, kèm vị trí dòng trên sheet. */
function summaryLines(sheet: SheetData): { spend: Line[]; total: Line | null; others: Line[] } {
  const off = colOffset(sheet.address);
  const rows: Line[] = [];
  sheet.values.forEach((row, at) => {
    const v = num(cellAt(row, VALUE_COL, off));
    if (v !== null) rows.push([text(cellAt(row, LABEL_COL, off)), v, at]);
  });

  const totalAt = rows.findIndex(([label]) => label === TOTAL_LABEL);
  const isOther = (label: string) => LABELS.has(label) && !SPEND_LABELS.includes(label);
  // Không thấy dòng Tổng chi thì không biết dòng lạ là gì: chỉ nhận nhãn chuẩn.
  const spend = totalAt === -1
    ? rows.filter(([label]) => SPEND_LABELS.includes(label))
    : rows.slice(0, totalAt).filter(([label, v]) => !isOther(label) && (label || v !== 0));
  const names = resolveSpendNames(spend.map(([label]) => label));

  return {
    spend: spend.map(([, v, at], i) => [names[i]!, v, at]),
    total: totalAt === -1 ? null : rows[totalAt]!,
    others: rows.filter(([label]) => isOther(label)),
  };
}

const pair = ([label, amount]: Line): [string, number] => [label, amount];

/** Đọc bảng tổng hợp M:O của sheet tháng. */
export function readSummary(sheet: SheetData): SummaryTable {
  const { spend, total, others } = summaryLines(sheet);
  return { spend: spend.map(pair), total: total?.[1] ?? 0, others: others.map(pair) };
}

/** Cộng một khoản chưa có trong file vào bảng tổng hợp của bản sheet đã đọc. Sửa thẳng vào `sheet`. */
export function addToSummary(sheet: SheetData, label: string, amount: number, spend: boolean): void {
  const col = VALUE_COL - colOffset(sheet.address);
  const lines = summaryLines(sheet);
  const line = [...lines.spend, ...lines.others].find(([l]) => l === label);
  for (const l of [line, spend ? lines.total : null]) {
    if (l) sheet.values[l[2]]![col] = l[1] + amount;
  }
}
