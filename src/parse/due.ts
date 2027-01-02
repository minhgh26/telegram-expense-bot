import { DEFERRED_SOURCES, type DeferredSource, isDeferredSource } from '../config';
import type { DueRule } from '../db';
import { parseAmount } from './amount';
import { type VNDate, fromExcelSerial, toExcelSerial } from './date';

export type DueChange =
  | { source: DeferredSource; cutoffDay: number; rule: DueRule }
  | { source: DeferredSource; off: true }
  | { source: DeferredSource; owed: number };

export type DueCommand = { ok: true; changes: DueChange[] } | { ok: false; error: string };

const USAGE = 'Gõ <code>/han hsbc 7 22</code> (chốt ngày 7, hạn trả ngày 22), '
  + '<code>/han hsbc 7 55 ngày</code> (chốt ngày 7, miễn lãi tối đa 55 ngày), '
  + '<code>/han hsbc nợ 300000</code> (app ngân hàng báo đang nợ 300.000đ) hoặc '
  + '<code>/han hsbc tat</code> để thôi nhắc. '
  + `Nguồn: ${Object.keys(DEFERRED_SOURCES).join(', ')}.`;

/** Số ngày miễn lãi tối đa tính từ đầu kỳ sao kê; kỳ dài một tháng, phần còn lại là sau ngày chốt. */
const CYCLE_DAYS = 30;

const SCHEDULE = /^(\d{1,2})\s+(\d{1,2})(\s*(?:n|ngay|ngày))?$/u;
const within = (n: number, min: number, max: number) => n >= min && n <= max;

/** Ngày chốt 1–31; hạn là ngày 1–31, hoặc 31–60 ngày miễn lãi. Cùng luật cho `/han` và trang web. */
export function isSchedule(cutoffDay: unknown, rule: { dueDay: unknown } | { freeDays: unknown }): boolean {
  const whole = (n: unknown, min: number, max: number) => Number.isInteger(n) && within(n as number, min, max);
  return whole(cutoffDay, 1, 31)
    && ('freeDays' in rule ? whole(rule.freeDays, CYCLE_DAYS + 1, 2 * CYCLE_DAYS) : whole(rule.dueDay, 1, 31));
}

function parseLine(line: string): DueChange | null {
  const [name = '', ...rest] = line.split(/\s+/);
  if (!isDeferredSource(name)) return null;
  const args = rest.join(' ');
  if (args === 'tat' || args === 'tắt') return { source: name, off: true };
  const debt = /^(?:nợ|no)\s+(\S+)$/u.exec(args)?.[1];
  if (debt) {
    const amount = parseAmount(debt);
    if (/^0+đ?$/u.test(debt)) return { source: name, owed: 0 };
    return amount?.kind === 'exact' ? { source: name, owed: amount.amount } : null;
  }
  const match = SCHEDULE.exec(args);
  if (!match) return null;
  const cutoffDay = Number(match[1]);
  const n = Number(match[2]);
  const rule: DueRule = match[3] ? { freeDays: n } : { dueDay: n };
  return isSchedule(cutoffDay, rule) ? { source: name, cutoffDay, rule } : null;
}

/** Phần chữ sau `/han`. Mỗi dòng một nguồn; sai một dòng thì không nhận dòng nào. */
export function parseDueCommand(args: string): DueCommand {
  const changes: DueChange[] = [];
  for (const raw of args.normalize('NFC').split('\n')) {
    const line = raw.replace(/^\s*\/han(@\w+)?/i, '').trim().toLowerCase();
    if (!line) continue;
    const change = parseLine(line);
    if (!change) {
      return { ok: false, error: `Không hiểu tin này, chưa đổi gì. ${USAGE}` };
    }
    changes.push(change);
  }
  return { ok: true, changes };
}

/** Một kỳ sao kê, mọi mốc là serial ngày Excel, tính cả hai đầu. */
export interface Statement { first: number; last: number; due: number }

/** Serial của ngày `day` trong tháng; tháng ngắn hơn thì lấy ngày cuối tháng. `m` được phép ngoài 1–12. */
function dayIn(y: number, m: number, day: number): number {
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return toExcelSerial({ y, m, d: Math.min(day, lastDay) });
}

/** Ngày cuối của tháng chứa `today`. */
export const monthEnd = ({ y, m }: VNDate): number => dayIn(y, m, 31);
/**
 * Ngày đầu tiên nhắc gộp cuối tháng: ngày 28, tức 3 ngày trước khi hết tháng 31 ngày.
 * Tháng 2 thì 28 đã là cuối tháng nên lùi về 3 ngày trước ngày cuối.
 */
export function monthReminderStart(today: VNDate): number {
  const end = monthEnd(today);
  return today.m === 2 ? end - 3 : dayIn(today.y, today.m, 28);
}
/** Ngày cuối của tháng liền trước. */
export const previousMonthEnd = ({ y, m }: VNDate): number => dayIn(y, m - 1, 31);

/** Ngày chốt của kỳ chứa ngày `serial`. */
export function cutoffAfter(cutoffDay: number, serial: number): number {
  const { y, m } = fromExcelSerial(serial);
  const last = dayIn(y, m, cutoffDay);
  return last >= serial ? last : dayIn(y, m + 1, cutoffDay);
}

/** Kỳ sao kê có hạn trả gần nhất, tính cả hôm nay. Khoản tiêu đúng ngày chốt thuộc kỳ đó. */
export function nextStatement(cutoffDay: number, rule: DueRule, today: VNDate): Statement {
  const now = toExcelSerial(today);
  // Hạn trả cách ngày chốt không quá một tháng nên kỳ chốt từ hai tháng trước là đủ sớm.
  for (let m = today.m - 2; ; m += 1) {
    const last = dayIn(today.y, m, cutoffDay);
    const due = 'freeDays' in rule
      ? last + rule.freeDays - CYCLE_DAYS
      : dayIn(today.y, cutoffDay < rule.dueDay ? m : m + 1, rule.dueDay);
    if (due >= now) return { first: dayIn(today.y, m - 1, cutoffDay) + 1, last, due };
  }
}

/** Kỳ ngay sau `statement`, nếu đã bắt đầu. */
export function runningStatement(
  cutoffDay: number, rule: DueRule, statement: Statement, today: VNDate,
): Statement | null {
  const after = nextStatement(cutoffDay, rule, fromExcelSerial(statement.due + 1));
  return after.first <= toExcelSerial(today) ? after : null;
}
