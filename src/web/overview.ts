import { DEFERRED_SOURCES, sheetName } from '../config';
import { listPayDue } from '../db';
import type { Env } from '../env';
import { spendingUntil, summarizeMonth } from '../graph/month';
import type { SheetData } from '../graph/sheet';
import { hasWorkbook, missingWorkbookText } from '../graph/workbook-year';
import { dueItems, sheetReader } from '../handlers/due';
import { fromExcelSerial, toExcelSerial, vnToday } from '../parse/date';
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

/** Số chưa trả của từng nguồn — cùng cách tính với `/han`. */
export async function dueOverview(env: Env) {
  const today = vnToday(Date.now());
  const serial = toExcelSerial(today);
  const items = await dueItems(sheetReader(env), await listPayDue(env.DB), today, serial);
  return items.map(({ config, statement, amounts }) => ({
    source: config.source,
    label: DEFERRED_SOURCES[config.source].label,
    unpaid: amounts?.unpaid.amount ?? null,
    undated: amounts?.unpaid.undated ?? 0,
    statement: amounts?.statement.amount ?? null,
    closed: serial > statement.last,
    due: dm(fromExcelSerial(statement.due)),
    days: statement.due - serial,
  }));
}
