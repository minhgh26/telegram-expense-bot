import { sheetName } from '../config';
import type { Env } from '../env';
import { AuthExpiredError } from '../graph/auth';
import type { SheetData } from '../graph/sheet';
import { readSheet } from '../graph/workbook';
import { hasWorkbook, missingWorkbookText } from '../graph/workbook-year';
import { summarizeYear } from '../graph/year';
import { vnToday } from '../parse/date';
import { sendMessage } from '../telegram/api';
import { yearText } from '../telegram/year';

/** Số sheet đọc cùng lúc: đủ nhanh mà không dồn cả năm vào Excel một lượt. */
const PARALLEL = 4;

/** `/nam [năm]`: tổng kết một năm, bỏ trống = năm nay. */
export async function handleYear(env: Env, chatId: number, args: string): Promise<void> {
  const today = vnToday(Date.now());
  const token = args.trim();
  if (token && !/^(\d{2}|\d{4})$/.test(token)) {
    await sendMessage(env, chatId,
      '⚠️ Không hiểu năm cần xem. Gõ <code>/nam</code> hoặc <code>/nam 2026</code>.');
    return;
  }
  const year = !token ? today.y : Number(token) + (token.length === 2 ? 2000 : 0);
  if (!hasWorkbook(env, year)) {
    await sendMessage(env, chatId, `⚠️ ${missingWorkbookText(year)}`);
    return;
  }
  if (year > today.y) {
    await sendMessage(env, chatId, `Năm ${year} chưa bắt đầu nên chưa có gì để tổng kết.`);
    return;
  }

  const openMonth = year === today.y ? today.m : null;
  const months = Array.from({ length: openMonth ?? 12 }, (_, i) => i + 1);
  const sheets: { month: number; sheet: SheetData }[] = [];
  const unread: number[] = [];
  let authExpired = false;
  const read = async (batch: number[]) => {
    const results = await Promise.allSettled(
      batch.map((m) => readSheet(env, year, sheetName(m))));
    results.forEach((r, i) => {
      const month = batch[i]!;
      if (r.status === 'fulfilled') { sheets.push({ month, sheet: r.value }); return; }
      console.error(`doc sheet thang ${month}/${year} that bai:`, r.reason);
      unread.push(month);
      authExpired ||= r.reason instanceof AuthExpiredError;
    });
  };

  // Tháng đầu đọc MỘT MÌNH để access token được làm mới trước: đọc song song lúc token vừa hết
  // hạn thì các lượt cùng đổi một refresh token, mà mỗi refresh token chỉ đổi được một lần.
  await read(months.slice(0, 1));
  for (let i = 1; i < months.length && !authExpired; i += PARALLEL) {
    await read(months.slice(i, i + PARALLEL));
  }

  if (authExpired) {
    await sendMessage(env, chatId,
      '🔑 Hết hiệu lực xác thực, chưa đọc được file. Gửi /reauth để cấp quyền lại.');
    return;
  }
  if (!sheets.length) {
    await sendMessage(env, chatId,
      `⚠️ Chưa đọc được file Excel năm ${year}. Bạn thử lại sau ít phút.`);
    return;
  }
  await sendMessage(
    env, chatId, yearText(summarizeYear(sheets, openMonth), year, today, openMonth, unread));
}
