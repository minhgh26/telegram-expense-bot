import { DEFERRED_SOURCES, type DeferredSource } from '../config';
import type { PayDue } from '../db';
import type { DeferredSpending } from '../graph/month';
import { fromExcelSerial } from '../parse/date';
import type { Statement } from '../parse/due';
import { alignedRows, dm, formatVND } from './format';

export interface DueItem {
  config: PayDue;
  /** Kỳ có hạn trả gần nhất */
  statement: Statement;
  /**
   * Mọi khoản chưa trả, phần thuộc `statement`, và phần của các kỳ trước nó. `later`: các khoản chưa bút toán, nằm ở
   * kỳ còn chưa bắt đầu, KHÔNG có trong `unpaid`. null = chưa đọc được file Excel
   */
  amounts: {
    unpaid: DeferredSpending; statement: DeferredSpending; older: DeferredSpending; later: number;
  } | null;
}

const day = (serial: number) => dm(fromExcelSerial(serial));
const period = (s: Statement) => `${day(s.first)}–${day(s.last)}`;
const name = (source: DeferredSource) =>
  `${DEFERRED_SOURCES[source].emoji} <b>${DEFERRED_SOURCES[source].label}</b>`;
const left = (s: Statement, today: number) =>
  s.due === today ? 'hôm nay' : `còn ${s.due - today} ngày`;
const undatedNote = (n: number) => `Chưa tính ${formatVND(n)} của các khoản thiếu ngày.`;
const laterNote = (n: number) => `Chưa gồm ${formatVND(n)} chưa bút toán, tính sang kỳ sau.`;
const DISCLAIMER = 'Số này cộng từ các khoản đã ghi, chưa gồm phí và lãi. Đối chiếu với app trước khi trả.';

const button = (text: string, data: string) =>
  ({ inline_keyboard: [[{ text, callback_data: data }]] });
const target = (serial: number, source: DeferredSource | null) =>
  `${serial}${source ? `:${source}` : ''}`;

export const paidButton = (through: number, source: DeferredSource | null = null) =>
  button(`✅ Đã trả hết đến ${day(through)}`, `han:paid:${target(through, source)}`);
/** Trả mốc về `before` khi bấm nhầm. */
export const unpaidButton = (before: number, source: DeferredSource | null) =>
  button('↩️ Bấm nhầm, chưa trả', `han:unpaid:${target(before, source)}`);

export function paidText(source: DeferredSource | null, through: number, paid: boolean): string {
  const who = source ? DEFERRED_SOURCES[source].label : 'Tất cả thẻ và ví';
  return paid
    ? `✅ ${who}: đã trả hết các khoản đến ${day(through)}. Từ giờ chỉ tính khoản sau ngày đó.`
    : `↩️ ${who}: tính lại là chưa trả từ ${day(through + 1)}.`;
}

/** Tin nhắc gộp ngày cuối tháng. */
export function monthReminderText(items: DueItem[], through: number): string {
  const lines = ['🔔 <b>Cuối tháng, trả thẻ và ví</b>'];
  const known = items.flatMap((i) => (i.amounts ? [{ ...i, unpaid: i.amounts.unpaid }] : []));
  if (known.length < items.length) {
    lines.push('Chưa đọc được file Excel nên chưa có số tiền. Bạn xem trong app, hoặc gõ /han sau ít phút.');
    return lines.join('\n');
  }
  const total = known.reduce((sum, i) => sum + i.unpaid.amount, 0);
  const undated = known.reduce((sum, i) => sum + i.unpaid.undated, 0);
  lines.push(
    `Các khoản chưa trả, đến hết ${day(through)}:`,
    `<pre>${alignedRows([
      ...known.map((i): [string, string] =>
        [DEFERRED_SOURCES[i.config.source].label, formatVND(i.unpaid.amount)]),
      ['Tổng', formatVND(total)],
    ])}</pre>`,
  );
  const later = known.reduce((sum, i) => sum + i.amounts!.later, 0);
  if (later) lines.push(laterNote(later));
  if (undated) lines.push(undatedNote(undated));
  lines.push(DISCLAIMER);
  return lines.join('\n');
}

/** Tin nhắc trước hạn của một nguồn. `spending` null = chưa đọc được file Excel. */
export function reminderText(
  source: DeferredSource, s: Statement, today: number, spending: DeferredSpending | null,
): string {
  const lines = ['🔔 Sắp đến hạn trả', name(source), `Hạn trả: <b>${day(s.due)}</b> (${left(s, today)})`];
  if (!spending) {
    lines.push(`Chưa đọc được file Excel nên chưa có số tiền kỳ ${period(s)}. Bạn xem trong app nhé.`);
    return lines.join('\n');
  }
  lines.push(
    `Cần trả: <b>${formatVND(spending.amount)}</b>`,
    `Kỳ ${period(s)}, ${spending.count} khoản chưa trả.`,
  );
  if (spending.undated) lines.push(undatedNote(spending.undated));
  lines.push('', DISCLAIMER);
  return lines.join('\n');
}

/** Tin trả lời `/han`. */
export function dueListText(items: DueItem[], today: number, saved: boolean): string {
  const head = saved ? '✅ Đã lưu.\n\n' : '';
  if (!items.length) {
    return `${head}Chưa đặt hạn trả cho thẻ hay ví nào. `
      + 'Gõ <code>/han hsbc 7 22</code> nếu HSBC chốt ngày 7, hạn trả ngày 22.';
  }
  const blocks = items.map(({ config, statement: s, amounts }) => {
    const rule = 'dueDay' in config.rule
      ? `hạn ${config.rule.dueDay}` : `miễn lãi ${config.rule.freeDays} ngày`;
    const lines = [`${name(config.source)} · chốt ${config.cutoffDay}, ${rule}`];
    if (amounts) {
      lines.push(`Chưa trả: <b>${formatVND(amounts.unpaid.amount + amounts.later)}</b> (${config.balance
        ? `gồm ${formatVND(config.balance.amount)} nợ trước ${day(config.balance.serial)}`
        : `từ ${day(config.paidThrough + 1)}`})`);
    }
    if (amounts?.later) lines.push(`Trong đó ${formatVND(amounts.later)} chưa bút toán, tính sang kỳ sau.`);
    const share = amounts
      ? `: ${formatVND(amounts.statement.amount)}, kỳ ${period(s)}${today <= s.last ? ', chưa chốt' : ''}` : '';
    lines.push(`Hạn tới ${day(s.due)} (${left(s, today)})${share}`);
    if (amounts?.unpaid.undated) lines.push(undatedNote(amounts.unpaid.undated));
    return lines.join('\n');
  });
  if (items.some((i) => !i.amounts)) {
    blocks.push('⚠️ Chưa đọc được file Excel nên thiếu số tiền. Bạn gõ lại /han sau ít phút.');
  } else if (items.length > 1) {
    const total = items.reduce((sum, i) => sum + i.amounts!.unpaid.amount + i.amounts!.later, 0);
    blocks.push(`<b>Tổng chưa trả: ${formatVND(total)}</b>`);
  }
  return head + blocks.join('\n\n');
}
