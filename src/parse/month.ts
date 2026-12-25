import type { VNDate } from './date';

export interface VNMonth { y: number; m: number }

export type MonthQuery =
  | { ok: true; month: VNMonth; base: VNMonth }
  | { ok: false; error: string };

const USAGE = 'Gõ <code>/thang</code>, <code>/thang 11</code>, <code>/thang 12/2026</code> '
  + 'hoặc <code>/thang 11 8</code> để so tháng 11 với tháng 8.';

/** `11`, `t11`, `11/2026`, `11/26`, `11-2026` */
const MONTH = /^t?(\d{1,2})(?:[/-](\d{2}|\d{4}))?$/i;

export const sameMonth = (a: VNMonth, b: VNMonth): boolean => a.y === b.y && a.m === b.m;

export const previousMonth = ({ y, m }: VNMonth): VNMonth =>
  m === 1 ? { y: y - 1, m: 12 } : { y, m: m - 1 };

/** Không gõ năm: lần gần nhất của tháng đó, tính cả tháng này — `12` gõ vào tháng 1/2027 là 12/2026. */
export function parseMonth(token: string, today: VNDate): VNMonth | null {
  const match = MONTH.exec(token);
  if (!match) return null;
  const m = Number(match[1]);
  if (m < 1 || m > 12) return null;
  if (!match[2]) return { y: m > today.m ? today.y - 1 : today.y, m };
  return { y: match[2].length === 2 ? 2000 + Number(match[2]) : Number(match[2]), m };
}

/** Phần chữ sau `/thang`: tháng cần xem, rồi tháng để so (bỏ trống = tháng liền trước). */
export function parseMonthQuery(args: string, today: VNDate): MonthQuery {
  const tokens = args.trim().split(/\s+/).filter(Boolean);
  const months = tokens.map((t) => parseMonth(t, today));
  if (months.length > 2 || months.includes(null)) {
    return { ok: false, error: `Không hiểu tháng cần xem. ${USAGE}` };
  }
  const month = months[0] ?? { y: today.y, m: today.m };
  const base = months[1] ?? previousMonth(month);
  if (sameMonth(month, base)) {
    return { ok: false, error: `Hai tháng cần so phải khác nhau. ${USAGE}` };
  }
  return { ok: true, month, base };
}
