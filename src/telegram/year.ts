import type { YearSummary } from '../graph/year';
import { type VNDate, fromExcelSerial } from '../parse/date';
import { alignedRows, dm, esc, formatVND } from './format';

const DESCRIPTION_WIDTH = 18;

const monthList = (ms: number[]) => ms.map((m) => `T${m}`).join(', ');
const span = (ms: number[]) =>
  (ms.length === 1 ? `T${ms[0]}` : `T${ms[0]}–T${ms[ms.length - 1]}`);

function growthLines(s: YearSummary, openMonth: number | null, unread: number[]): string[] {
  if (unread.length) return ['Chưa so được vì còn tháng chưa đọc được.'];
  if (!s.growth) return ['Chưa so được: cần ít nhất hai tháng đã trọn.'];
  const { early, late, top } = s.growth;
  const scope = `${span(late)} so với ${span(early)}`
    + (openMonth === null ? '' : `, không tính T${openMonth} vì chưa hết tháng`);
  if (!top) return ['Không nhóm nào tăng.', `(${scope})`];
  const percent = top.before > 0
    ? ` (+${Math.round(((top.after - top.before) / top.before) * 100)}%)` : '';
  return [
    `${esc(top.label)}: trung bình ${formatVND(top.before)} → ${formatVND(top.after)} mỗi tháng${percent}`,
    `(${scope})`,
  ];
}

/** Tin trả lời `/nam`. `openMonth` là tháng chưa hết, `unread` là các tháng không đọc được. */
export function yearText(
  s: YearSummary, year: number, today: VNDate, openMonth: number | null, unread: number[],
): string {
  const biggest = s.biggest.map((i): [string, string] => {
    const when = i.date === null ? `T${i.month}` : dm(fromExcelSerial(i.date));
    const times = i.times > 1 ? ` (${i.times} lần)` : '';
    return [
      `${when} ${(i.description || '(không mô tả)').slice(0, DESCRIPTION_WIDTH)}${times}`,
      formatVND(i.amount),
    ];
  });
  const block = (rows: [string, string][]) => `<pre>${esc(alignedRows(rows))}</pre>`;
  const money = (rows: [string, number][]) =>
    rows.map(([label, v]): [string, string] => [label, formatVND(v)]);

  const lines = [
    `<b>Tổng kết năm ${year}</b>${openMonth === null ? '' : ` (đến ${dm(today)})`}`,
  ];
  if (unread.length) {
    lines.push(`⚠️ Chưa đọc được ${monthList(unread)}, các số dưới đây CHƯA gồm những tháng này. `
      + 'Bạn thử lại sau ít phút.');
  }
  lines.push(`<b>Tổng chi: ${formatVND(s.total)}</b>`, `Thu nhập: ${formatVND(s.income)}`);
  if (s.average !== null) lines.push(`Trung bình mỗi tháng đã trọn: ${formatVND(s.average)}`);
  lines.push(
    '', '<b>Theo nhóm</b>', block(money([...s.spend, ...s.others])),
    '', '<b>Tháng chi nhiều nhất</b>',
    s.topMonth
      ? `Tháng ${s.topMonth.month}: ${formatVND(s.topMonth.total)}`
        + (s.topMonth.month === openMonth ? ' (chưa hết tháng)' : '')
      : 'Chưa có khoản chi nào.',
    '', '<b>Nhóm tăng mạnh nhất</b>', ...growthLines(s, openMonth, unread),
    '', '<b>Các khoản lớn nhất</b>', block(biggest),
  );
  if (s.mismatched.length) {
    lines.push(`⚠️ ${monthList(s.mismatched)}: cộng từng khoản không khớp dòng Tổng chi, `
      + 'nên danh sách khoản lớn nhất có thể thiếu hoặc sai.');
  }
  return lines.join('\n');
}
