import { DEFERRED_SOURCES, type DeferredSource, isDeferredSource } from '../config';
import { type VNDate, toExcelSerial } from './date';

export type DueChange =
  | { source: DeferredSource; cutoffDay: number; dueDay: number }
  | { source: DeferredSource; off: true };

export type DueCommand = { ok: true; changes: DueChange[] } | { ok: false; error: string };

const USAGE = 'Gõ <code>/han hsbc 7 22</code> (chốt ngày 7, hạn trả ngày 22) hoặc '
  + '<code>/han hsbc tat</code> để thôi nhắc. '
  + `Nguồn: ${Object.keys(DEFERRED_SOURCES).join(', ')}.`;

const isDay = (n: number) => Number.isInteger(n) && n >= 1 && n <= 31;

/** Phần chữ sau `/han`. Mỗi dòng một nguồn; sai một dòng thì không nhận dòng nào. */
export function parseDueCommand(args: string): DueCommand {
  const changes: DueChange[] = [];
  for (const line of args.split('\n')) {
    const [name, a, b, ...rest] =
      line.replace(/^\s*\/han(@\w+)?/i, '').trim().toLowerCase().split(/\s+/);
    if (!name) continue;
    if (isDeferredSource(name) && rest.length === 0) {
      if ((a === 'tat' || a === 'tắt') && b === undefined) {
        changes.push({ source: name, off: true });
        continue;
      }
      const cutoffDay = Number(a);
      const dueDay = Number(b);
      if (isDay(cutoffDay) && isDay(dueDay)) {
        changes.push({ source: name, cutoffDay, dueDay });
        continue;
      }
    }
    return { ok: false, error: `Không hiểu ngày chốt và hạn trả, chưa đổi gì. ${USAGE}` };
  }
  return { ok: true, changes };
}

/** Một kỳ sao kê, mọi mốc là serial ngày Excel, tính cả hai đầu. */
export interface Statement { first: number; last: number; due: number }

/** Serial của ngày `day` trong tháng; tháng ngắn hơn thì lấy ngày cuối tháng. `m` được phép ≤ 0. */
function dayIn(y: number, m: number, day: number): number {
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return toExcelSerial({ y, m, d: Math.min(day, lastDay) });
}

/**
 * Kỳ sao kê có hạn trả gần nhất, tính cả hôm nay. Khoản tiêu đúng ngày chốt thuộc kỳ đó.
 * Hạn trả luôn là lần đầu tiên ngày `dueDay` xuất hiện sau ngày chốt.
 */
export function nextStatement(cutoffDay: number, dueDay: number, today: VNDate): Statement {
  const m = dayIn(today.y, today.m, dueDay) >= toExcelSerial(today) ? today.m : today.m + 1;
  const due = dayIn(today.y, m, dueDay);
  const cutoffMonth = cutoffDay < dueDay ? m : m - 1;
  return {
    first: dayIn(today.y, cutoffMonth - 1, cutoffDay) + 1,
    last: dayIn(today.y, cutoffMonth, cutoffDay),
    due,
  };
}
