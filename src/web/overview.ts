import { DEFERRED_SOURCES, type DeferredSource, isDeferredSource, sheetName } from '../config';
import { type DueRule, listPayDue } from '../db';
import type { Env } from '../env';
import { spendingUntil, summarizeMonth } from '../graph/month';
import type { SheetData } from '../graph/sheet';
import { hasWorkbook, missingWorkbookText } from '../graph/workbook-year';
import { dueItems, setSchedule, sheetReader } from '../handlers/due';
import { fromExcelSerial, toExcelSerial, vnToday } from '../parse/date';
import { listUnposted } from '../unposted';
import { type Statement, isSchedule, runningStatement } from '../parse/due';
import { dm } from '../telegram/format';

/** Người dùng đọc được: thiếu file năm này. */
export class NoWorkbookError extends Error {}

/** Tháng này, so với cùng kỳ tháng trước — cùng cách tính với `/thang`. */
export async function monthOverview(env: Env) {
  const today = vnToday(Date.now());
  if (!hasWorkbook(env, today.y)) throw new NoWorkbookError(missingWorkbookText(today.y));
  // Đọc lần lượt, không song song — xem `handleMonth`.
  const read = sheetReader(env);
  const sheet = await read(today.y, today.m);
  const summary = summarizeMonth(sheet);
  const spend = [...summary.byCategory].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);

  const base = today.m === 1 ? { y: today.y - 1, m: 12 } : { y: today.y, m: today.m - 1 };
  let previous: { month: number; now: number; before: number } | null = null;
  if (hasWorkbook(env, base.y)) {
    try {
      const until = (s: SheetData, m: { y: number; m: number }) =>
        spendingUntil(s, toExcelSerial({ ...m, d: today.d })).total;
      previous = {
        month: base.m, now: until(sheet, today), before: until(await read(base.y, base.m), base),
      };
    } catch (err) {
      console.error('doc thang truoc cho trang web that bai:', err);
    }
  }
  return {
    title: sheetName(today.m), day: today.d, total: summary.total, income: summary.income,
    spend, others: summary.rows.filter(([label]) => !summary.byCategory.has(label)), previous,
  };
}

/**
 * Ngày sao kê, hạn trả và số chưa trả của từng nguồn, tách theo kỳ — cùng cách tính với `/han`.
 * Nguồn chưa đặt ngày vẫn có mặt, với `rule` null. `only`: chỉ một nguồn.
 */
export async function dueOverview(env: Env, only?: DeferredSource) {
  const today = vnToday(Date.now());
  const now = toExcelSerial(today);
  const sources = only ? [only] : Object.keys(DEFERRED_SOURCES) as DeferredSource[];
  const configs = (await listPayDue(env.DB)).filter((c) => sources.includes(c.source));
  const items = new Map((await dueItems(
    sheetReader(env), configs, await listUnposted(env.DB), today, now,
  )).map((i) => [i.config.source, i]));
  const show = (s: Statement, amount: number | null) => {
    const at = (serial: number) => Math.round(Math.min(100, 100 * (serial - s.first) / (s.due - s.first)));
    return {
      first: dm(fromExcelSerial(s.first)), last: dm(fromExcelSerial(s.last)), due: dm(fromExcelSerial(s.due)),
      days: s.due - now, closed: now > s.last, amount, cutAt: at(s.last), nowAt: at(now),
    };
  };
  return sources.map((source) => {
    const item = items.get(source);
    const base = { source, label: DEFERRED_SOURCES[source].label };
    if (!item) return { ...base, rule: null, older: 0, later: 0, undated: 0, statements: [] };
    const { config: { cutoffDay, rule }, statement, amounts } = item;
    const running = runningStatement(cutoffDay, rule, statement, today);
    return {
      ...base, rule: { cutoffDay, ...rule },
      older: amounts?.older.amount ?? 0,
      // Chưa bút toán, thuộc kỳ còn chưa bắt đầu: không nằm trong kỳ nào dưới đây.
      later: amounts?.later ?? 0,
      undated: amounts?.unpaid.undated ?? 0,
      statements: [
        show(statement, amounts && amounts.statement.amount),
        ...(running ? [show(running, amounts && amounts.unpaid.amount - amounts.older.amount - amounts.statement.amount)] : []),
      ],
    };
  });
}

/** Trang Cài đặt đổi ngày sao kê, hạn trả của một nguồn. null = không hợp lệ, chưa đổi gì. */
export async function saveDue(env: Env, chatId: number, body: Record<string, unknown> | null) {
  const { source, cutoffDay, freeDays, dueDay } = body ?? {};
  const rule = freeDays === undefined ? { dueDay } : { freeDays };
  if (typeof source !== 'string' || !isDeferredSource(source) || !isSchedule(cutoffDay, rule)) return null;
  // Nguồn đã đặt từ Telegram thì tin nhắc vẫn về đúng chat cũ.
  const old = (await listPayDue(env.DB)).find((p) => p.source === source);
  await setSchedule(env, old?.chatId ?? chatId, { source, cutoffDay: cutoffDay as number, rule: rule as DueRule });
  return (await dueOverview(env, source))[0]!;
}
