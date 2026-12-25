import { DEFERRED_SOURCES, type DeferredSource } from '../config';
import type { DeferredSpending } from '../graph/month';
import { fromExcelSerial } from '../parse/date';
import type { Statement } from '../parse/due';
import { dm, formatVND } from './format';

const day = (serial: number) => dm(fromExcelSerial(serial));
const period = (s: Statement) => `${day(s.first)}–${day(s.last)}`;
const name = (source: DeferredSource) =>
  `${DEFERRED_SOURCES[source].emoji} <b>${DEFERRED_SOURCES[source].label}</b>`;
const left = (s: Statement, today: number) =>
  s.due === today ? 'hôm nay' : `còn ${s.due - today} ngày`;
const undatedNote = (n: number) => `Chưa tính ${formatVND(n)} của các khoản thiếu ngày.`;

/** Tin nhắc trước hạn. `spending` null = chưa đọc được file Excel. */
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
    `Kỳ ${period(s)}, ${spending.count} khoản.`,
  );
  if (spending.undated) lines.push(undatedNote(spending.undated));
  lines.push('', 'Số này cộng từ các khoản đã ghi, chưa gồm phí và lãi. Đối chiếu với app trước khi trả.');
  return lines.join('\n');
}

/** Tin trả lời `/han`. */
export function dueListText(
  items: {
    config: { source: DeferredSource; cutoffDay: number; dueDay: number };
    statement: Statement; spending: DeferredSpending | null;
  }[],
  today: number, saved: boolean,
): string {
  const head = saved ? '✅ Đã lưu.\n\n' : '';
  if (!items.length) {
    return `${head}Chưa đặt hạn trả cho thẻ hay ví nào. `
      + 'Gõ <code>/han hsbc 7 22</code> nếu HSBC chốt ngày 7, hạn trả ngày 22.';
  }
  const blocks = items.map(({ config, statement: s, spending }) => {
    const lines = [
      `${name(config.source)} · chốt ${config.cutoffDay}, hạn ${config.dueDay}`,
      `Hạn tới: ${day(s.due)} (${left(s, today)})`,
    ];
    if (spending) {
      const open = today <= s.last ? ', chưa chốt' : '';
      lines.push(`Cần trả: <b>${formatVND(spending.amount)}</b> (kỳ ${period(s)}${open})`);
      if (spending.undated) lines.push(undatedNote(spending.undated));
    }
    return lines.join('\n');
  });
  if (items.some((i) => !i.spending)) {
    blocks.push('⚠️ Chưa đọc được file Excel nên thiếu số tiền. Bạn gõ lại /han sau ít phút.');
  }
  return head + blocks.join('\n\n');
}
