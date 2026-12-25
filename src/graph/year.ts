import { type SpendRow, spendRows, summarizeMonth } from './month';
import type { SheetData } from './sheet';

export interface YearItem {
  description: string;
  /** Serial ngày Excel của lần đầu, `null` nếu khoản thiếu ngày */
  date: number | null;
  month: number;
  amount: number;
  /** Số khoản cùng mô tả và cùng số tiền trong năm, ví dụ tiền nhà hằng tháng */
  times: number;
}

export interface Growth {
  label: string;
  /** Chi trung bình mỗi tháng của nhóm ở hai đầu năm */
  before: number;
  after: number;
}

export interface YearSummary {
  total: number;
  income: number;
  /** Trung bình một tháng, chỉ tính các tháng đã trọn; `null` khi chưa có tháng nào trọn */
  average: number | null;
  /** Nhóm chi, từ nhiều đến ít */
  spend: [label: string, amount: number][];
  /** Đầu tư, tiết kiệm */
  others: [label: string, amount: number][];
  topMonth: { month: number; total: number } | null;
  /** `null` = chưa đủ hai tháng trọn để so */
  growth: { early: number[]; late: number[]; top: Growth | null } | null;
  biggest: YearItem[];
  /** Tháng có tổng từng khoản lệch với bảng tổng hợp: danh sách khoản lớn có thể sai */
  mismatched: number[];
}

const BIGGEST = 5;
const SOURCE = /^\[\w+\]\s*/;

const sum = (ns: number[]) => ns.reduce((a, b) => a + b, 0);

function biggestItems(months: { month: number; items: SpendRow[] }[]): YearItem[] {
  const merged = new Map<string, YearItem>();
  for (const { month, items } of months) {
    for (const { description: raw, date, amount } of items) {
      const description = raw.replace(SOURCE, '');
      const key = `${description.toLowerCase()}|${amount}`;
      const seen = merged.get(key);
      if (seen) seen.times += 1;
      else merged.set(key, { description, date, month, amount, times: 1 });
    }
  }
  return [...merged.values()]
    .filter((i) => i.amount > 0)
    .sort((a, b) => b.amount - a.amount)
    .slice(0, BIGGEST);
}

/**
 * Gộp các sheet tháng đã đọc của một năm, theo thứ tự tháng. `openMonth` là tháng chưa hết:
 * có trong tổng năm, nhưng không vào trung bình và không dùng để tìm nhóm tăng.
 *
 * Nhóm tăng mạnh nhất = nhóm có mức chi trung bình mỗi tháng tăng nhiều TIỀN nhất từ nửa đầu
 * sang nửa sau của các tháng đã trọn (số tháng lẻ thì bỏ tháng giữa). Không so theo phần trăm:
 * nhóm từ 10k lên 50k sẽ luôn đứng đầu.
 */
export function summarizeYear(
  sheets: { month: number; sheet: SheetData }[], openMonth: number | null,
): YearSummary {
  const months = sheets.map(({ month, sheet }) => {
    const s = summarizeMonth(sheet);
    const others = s.rows.filter(([label]) => !s.byCategory.has(label));
    return { ...s, month, others, items: spendRows(sheet) };
  });

  const totals = (pick: (m: typeof months[number]) => Iterable<[string, number]>) => {
    const out = new Map<string, number>();
    for (const m of months) {
      for (const [label, v] of pick(m)) out.set(label, (out.get(label) ?? 0) + v);
    }
    return [...out];
  };
  const spend = totals((m) => m.byCategory).sort((a, b) => b[1] - a[1]);

  // Các tháng trước khi bắt đầu dùng file đều bằng 0, không được kéo trung bình xuống.
  const started = months.findIndex((m) => m.total > 0);
  const full = started === -1 ? [] : months.slice(started).filter((m) => m.month !== openMonth);

  const half = Math.floor(full.length / 2);
  let growth: YearSummary['growth'] = null;
  if (half > 0) {
    const early = full.slice(0, half);
    const late = full.slice(-half);
    const mean = (ms: typeof months, label: string) =>
      sum(ms.map((m) => m.byCategory.get(label) ?? 0)) / half;
    const top = spend
      .map(([label]): Growth => ({ label, before: mean(early, label), after: mean(late, label) }))
      .sort((a, b) => (b.after - b.before) - (a.after - a.before))[0];
    growth = {
      early: early.map((m) => m.month),
      late: late.map((m) => m.month),
      top: top && Math.round(top.after - top.before) > 0 ? top : null,
    };
  }

  const best = months.reduce<typeof months[number] | null>(
    (a, m) => (m.total > (a?.total ?? 0) ? m : a), null);

  return {
    total: sum(months.map((m) => m.total)),
    income: sum(months.map((m) => m.income)),
    average: full.length ? sum(full.map((m) => m.total)) / full.length : null,
    spend,
    others: totals((m) => m.others),
    topMonth: best && { month: best.month, total: best.total },
    growth,
    biggest: biggestItems(months),
    mismatched: months
      .filter((m) => Math.abs(sum(m.items.map((r) => r.amount)) - m.total) >= 1)
      .map((m) => m.month),
  };
}
