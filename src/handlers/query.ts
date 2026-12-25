import { sheetName } from '../config';
import type { Env } from '../env';
import { spendingUntil, summarizeMonth } from '../graph/month';
import {
  SPEND_BLOCKS, type SheetData, cellAt, colOffset, num, text,
} from '../graph/sheet';
import { readSheet } from '../graph/workbook';
import { hasWorkbook, missingWorkbookText } from '../graph/workbook-year';
import { toExcelSerial, vnToday } from '../parse/date';
import { type VNMonth, parseMonthQuery, sameMonth } from '../parse/month';
import { sendMessage } from '../telegram/api';
import {
  alignedRows, comparisonText, esc, formatVND, monthName, monthText,
} from '../telegram/format';
import { failureText } from './failure';

export async function handleToday(env: Env, chatId: number): Promise<void> {
  const today = vnToday(Date.now());
  if (!hasWorkbook(env, today.y)) {
    await sendMessage(env, chatId, `⚠️ ${missingWorkbookText(today.y)}`);
    return;
  }
  const serial = toExcelSerial(today);

  let cur: SheetData;
  try {
    cur = await readSheet(env, today.y, sheetName(today.m));
  } catch (err) {
    console.error('doc sheet hom nay that bai:', err);
    await sendMessage(env, chatId, failureText(err, 'chưa xem được chi tiêu hôm nay', '/today'));
    return;
  }

  const items: [string, string][] = [];
  let total = 0;
  const off = colOffset(cur.address);
  for (const row of cur.values) {
    for (const c of SPEND_BLOCKS) {
      const desc = text(cellAt(row, c, off));
      const d = num(cellAt(row, c + 1, off));
      const amt = num(cellAt(row, c + 2, off));
      if (d === serial && amt !== null && desc) {
        items.push([desc.slice(0, 22), formatVND(amt)]);
        total += amt;
      }
    }
  }

  const dm = `${String(today.d).padStart(2, '0')}/${String(today.m).padStart(2, '0')}`;
  await sendMessage(
    env, chatId,
    `<b>Hôm nay ${dm}</b>\n<pre>${esc(alignedRows(items))}</pre>\n<b>Tổng: ${formatVND(total)}</b>`,
  );
}

/**
 * `/thang [tháng] [tháng để so]`. Tháng này chưa hết thì hai vế chỉ tính đến cùng một ngày,
 * nếu không phép so luôn ra "giảm" cho tới cuối tháng.
 */
export async function handleMonth(env: Env, chatId: number, args: string): Promise<void> {
  const today = vnToday(Date.now());
  const query = parseMonthQuery(args, today);
  if (!query.ok) {
    await sendMessage(env, chatId, `⚠️ ${query.error}`);
    return;
  }
  const { month, base } = query;
  if (!hasWorkbook(env, month.y)) {
    await sendMessage(env, chatId, `⚠️ ${missingWorkbookText(month.y)}`);
    return;
  }

  // Đọc LẦN LƯỢT: đọc song song lúc access token vừa hết hạn thì hai lượt cùng đổi một
  // refresh token, mà mỗi refresh token chỉ đổi được một lần.
  const read = async ({ y, m }: VNMonth) =>
    (await Promise.allSettled([readSheet(env, y, sheetName(m))]))[0];
  const current = await read(month);
  if (current.status === 'rejected') {
    console.error('doc sheet thang that bai:', current.reason);
    await sendMessage(
      env, chatId,
      failureText(current.reason, `chưa đọc được ${monthName(month, today.y)}`, '/thang'),
    );
    return;
  }

  const summary = summarizeMonth(current.value);
  const previous = hasWorkbook(env, base.y) ? await read(base) : null;
  let comparison: string;
  if (previous === null) {
    comparison = `Chưa so sánh được: ${missingWorkbookText(base.y)}`;
  } else if (previous.status === 'rejected') {
    console.error('doc sheet thang de so that bai:', previous.reason);
    comparison = `⚠️ Chưa so sánh được vì chưa đọc được ${monthName(base, today.y)}.`;
  } else if (sameMonth(month, today) || sameMonth(base, today)) {
    const until = (sheet: SheetData, { y, m }: VNMonth) =>
      spendingUntil(sheet, toExcelSerial({ y, m, d: today.d }));
    const a = until(current.value, month);
    const b = until(previous.value, base);
    comparison = comparisonText(a, b, monthName(base, today.y), {
      day: today.d, undated: a.undated + b.undated, byCategory: a.reliable && b.reliable,
    });
  } else {
    comparison = comparisonText(
      summary, summarizeMonth(previous.value), monthName(base, today.y), null,
    );
  }

  await sendMessage(env, chatId, monthText(summary, monthName(month, today.y), comparison));
}
