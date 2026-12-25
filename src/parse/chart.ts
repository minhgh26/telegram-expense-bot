import type { VNDate } from './date';
import { type VNMonth, parseMonth } from './month';

export type ChartQuery =
  | { ok: true; kind: 'month'; month: VNMonth }
  | { ok: true; kind: 'year'; year: number }
  | { ok: false; error: string };

const USAGE = 'Gõ <code>/bieudo</code> hoặc <code>/bieudo 11</code> để xem một tháng theo nhóm, '
  + '<code>/bieudo nam</code> hoặc <code>/bieudo 2026</code> để xem cả năm theo tháng.';

/** Phần chữ sau `/bieudo`: bỏ trống = tháng này, `nam` = năm nay, bốn chữ số = năm đó. */
export function parseChartQuery(args: string, today: VNDate): ChartQuery {
  const arg = args.trim().normalize('NFC').toLowerCase();
  if (!arg) return { ok: true, kind: 'month', month: { y: today.y, m: today.m } };
  const year = /^(?:(?:nam|năm)(?:\s+(\d{4}))?|(\d{4}))$/.exec(arg);
  if (year) return { ok: true, kind: 'year', year: Number(year[1] ?? year[2] ?? today.y) };
  const month = parseMonth(arg, today);
  return month
    ? { ok: true, kind: 'month', month }
    : { ok: false, error: `Không hiểu biểu đồ cần xem. ${USAGE}` };
}
