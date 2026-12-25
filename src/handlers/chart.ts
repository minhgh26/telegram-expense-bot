import { sheetName } from '../config';
import type { Env } from '../env';
import { categoryChart, yearChart } from '../chart/charts';
import type { Canvas } from '../chart/canvas';
import { encodePng } from '../chart/png';
import { AuthExpiredError } from '../graph/auth';
import { readSummary } from '../graph/summary';
import { readRange } from '../graph/workbook';
import { hasWorkbook, missingWorkbookText } from '../graph/workbook-year';
import { type ChartQuery, parseChartQuery } from '../parse/chart';
import { type VNDate, vnToday } from '../parse/date';
import { sameMonth } from '../parse/month';
import { sendMessage, sendPhoto } from '../telegram/api';
import { esc, formatVND, monthName } from '../telegram/format';

/** Chỉ đọc bảng tổng hợp, không đọc các khoản: xem cả năm phải đọc tới 12 sheet. */
const SUMMARY_RANGE = 'M1:O200';

const readMonth = async (env: Env, y: number, m: number) =>
  readSummary(await readRange(env, y, sheetName(m), SUMMARY_RANGE));

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const readErrorText = (reason: unknown, what: string) =>
  reason instanceof AuthExpiredError
    ? '🔑 Hết hiệu lực xác thực, chưa đọc được file. Gửi /reauth để cấp quyền lại.'
    : `⚠️ Chưa đọc được ${what} trong file Excel. Bạn thử lại sau ít phút.`;

/** `/bieudo [tháng | nam | năm]`: ảnh chi theo nhóm của một tháng, hoặc theo tháng của một năm. */
export async function handleChart(env: Env, chatId: number, args: string): Promise<void> {
  const today = vnToday(Date.now());
  const query = parseChartQuery(args, today);
  if (!query.ok) {
    await sendMessage(env, chatId, `⚠️ ${query.error}`);
    return;
  }
  const year = query.kind === 'year' ? query.year : query.month.y;
  if (!hasWorkbook(env, year)) {
    await sendMessage(env, chatId, `⚠️ ${missingWorkbookText(year)}`);
    return;
  }
  const result = query.kind === 'year'
    ? await buildYear(env, query.year, today)
    : await buildMonth(env, query.month, today);
  if (typeof result === 'string') {
    await sendMessage(env, chatId, result);
    return;
  }
  if (!await sendPhoto(env, chatId, await encodePng(result.chart), result.caption)) {
    await sendMessage(env, chatId, `${result.caption}\n\n⚠️ Chưa gửi được ảnh biểu đồ.`);
  }
}

/** Ảnh kèm chú thích, hoặc một câu trả lời bằng chữ khi không có gì để vẽ. */
type Built = { chart: Canvas; caption: string } | string;

async function buildMonth(
  env: Env, month: Extract<ChartQuery, { kind: 'month' }>['month'], today: VNDate,
): Promise<Built> {
  const name = monthName(month, today.y);
  let summary;
  try {
    summary = await readMonth(env, month.y, month.m);
  } catch (err) {
    console.error('doc sheet ve bieu do that bai:', err);
    return readErrorText(err, name);
  }
  const rows = summary.spend.filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  if (!rows.length) return `${capitalize(name)} chưa có khoản chi nào để vẽ.`;

  const { total } = summary;
  const [topLabel, topAmount] = rows[0]!;
  const share = total > 0 ? ` (${Math.round(topAmount / total * 100)}%)` : '';
  const unfinished = sameMonth(month, today) ? ', tháng chưa hết' : '';
  return {
    chart: categoryChart(
      `Chi tiêu tháng ${month.m}/${month.y}`, `Tổng chi ${formatVND(total)}${unfinished}`, rows,
    ),
    caption: `${capitalize(name)}: tổng chi ${formatVND(total)}. `
      + `Nhiều nhất là ${esc(topLabel)}, ${formatVND(topAmount)}${share}.`,
  };
}

async function buildYear(env: Env, year: number, today: VNDate): Promise<Built> {
  const last = year < today.y ? 12 : year === today.y ? today.m : 0;
  if (!last) return `Năm ${year} chưa có khoản chi nào để vẽ.`;

  // Đọc xong một tháng rồi mới đọc song song các tháng còn lại: đọc song song lúc access token
  // vừa hết hạn thì nhiều lượt cùng đổi một refresh token, mà mỗi token chỉ đổi được một lần.
  const first = (await Promise.allSettled([readMonth(env, year, last)]))[0];
  if (first.status === 'rejected' && first.reason instanceof AuthExpiredError) {
    return readErrorText(first.reason, `năm ${year}`);
  }
  const rest = await Promise.allSettled(
    Array.from({ length: last - 1 }, (_, i) => readMonth(env, year, i + 1)),
  );
  const totals = [...rest, first].map((r, i) => {
    if (r.status === 'fulfilled') return r.value.total;
    console.error(`doc sheet thang ${i + 1} ve bieu do that bai:`, r.reason);
    return null;
  });
  const failed = totals.flatMap((t, i) => (t === null ? [i + 1] : []));
  if (failed.length === last) return readErrorText(first.status === 'rejected' ? first.reason : null, `năm ${year}`);

  const spent = totals.flatMap((t, i) => (t !== null && t > 0 ? [{ m: i + 1, total: t }] : []));
  if (!spent.length) return `Năm ${year} chưa có khoản chi nào để vẽ.`;

  const unfinished = (m: number) => sameMonth({ y: year, m }, today);
  const sum = spent.reduce((s, c) => s + c.total, 0);
  const top = spent.reduce((a, b) => (b.total > a.total ? b : a));
  const full = spent.filter((c) => !unfinished(c.m));
  const average = full.length > 1
    ? ` Trung bình ${formatVND(full.reduce((s, c) => s + c.total, 0) / full.length)}/tháng`
      + ` (${full.length} tháng đã qua có khoản chi).`
    : '';
  const missing = failed.length ? `\n⚠️ Chưa đọc được tháng ${failed.join(', ')}, số trên chưa gồm.` : '';
  const note = spent.some((c) => unfinished(c.m)) ? `, cột nhạt là tháng ${today.m} chưa hết` : '';
  return {
    chart: yearChart(
      `Chi tiêu năm ${year}`, `Tổng chi ${formatVND(sum)}${note}`,
      totals.map((total, i) => ({ m: i + 1, total, partial: unfinished(i + 1) })),
    ),
    caption: `Năm ${year}: tổng chi ${formatVND(sum)}. Cao nhất là tháng ${top.m}, `
      + `${formatVND(top.total)}.${average}${missing}`,
  };
}
