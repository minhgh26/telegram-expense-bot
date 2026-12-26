import { DEFERRED_SOURCES, type DeferredSource } from '../config';
import type { FundCheck } from '../fund';
import { type Clue, type FundResult, totalOf } from '../graph/fund';
import { ACCOUNTS, ACCOUNT_KEYS, FUND_EXAMPLE } from '../parse/fund';
import { fromExcelSerial } from '../parse/date';
import { alignedRows, dm, esc, formatVND } from './format';

/** Lệch dưới mức này coi như khớp. */
const TOLERANCE = 1_000;
export const isMatch = (gap: number): boolean => Math.abs(gap) < TOLERANCE;

// Serial 0 của Excel (30/12/1899) là thứ Bảy.
const WEEKDAYS = ['thứ Bảy', 'Chủ nhật', 'thứ Hai', 'thứ Ba', 'thứ Tư', 'thứ Năm', 'thứ Sáu'];
const date = (serial: number) => dm(fromExcelSerial(serial));
const day = (serial: number) => `${WEEKDAYS[serial % 7]} ${date(serial)}`;
const block = (rows: [string, string][]) => `<pre>${alignedRows(rows)}</pre>`;
const plain = (description: string) => esc(description.replace(/^\[\w+\]\s*/, ''));

const balanceRows = (c: FundCheck): [string, string][] => [
  ...ACCOUNT_KEYS.map((k): [string, string] => [ACCOUNTS[k].label, formatVND(c.balances[k])]),
  ['Tổng', formatVND(totalOf(c.balances))],
];

export const recheckButton = (serial: number) => ({
  inline_keyboard: [[{ text: '🔄 Đã sửa sổ, tính lại', callback_data: `quy:${serial}` }]],
});

export const fundUsageText = [
  '🧮 <b>Kiểm quỹ</b>',
  `Gửi số dư thật đang có trong app: ${FUND_EXAMPLE}`,
  'Hoặc chỉ ba số theo thứ tự Timo, MBBank, ZaloPay: <code>/quy 5tr2 1tr 300k</code>',
  'Lần đầu là mốc. Từ lần sau, bot so tổng ba số dư với sổ và báo lệch bao nhiêu.',
].join('\n');

export const fundReminderText = [
  '🧮 <b>Kiểm quỹ tuần này</b>',
  'Mở Timo, MBBank, ZaloPay xem số dư rồi gửi ba số theo đúng thứ tự đó, ví dụ:',
  '<code>/quy 5tr2 1tr 300k</code>',
  '',
  'Vừa trả thẻ hay ví trả sau thì bấm Đã trả hết trong /han trước. Thôi nhắc: /quy tat',
].join('\n');

export const firstCheckText = (c: FundCheck): string => [
  `✅ <b>Đã lưu mốc kiểm quỹ ${date(c.day)}</b>`, block(balanceRows(c)),
  'Từ lần sau bot sẽ so với mốc này. Bot nhắc bạn lúc 20 giờ mỗi Chủ nhật. Nhập sai thì gửi lại trong hôm nay.',
].join('\n');

function clueText(clue: Clue, gap: number): string {
  if (clue.kind === 'day') {
    const habits = clue.habits.slice(0, 3)
      .map((h) => `${plain(h.description)} (khoảng ${formatVND(h.amount)})`).join(', ');
    const lines = [clue.empty ? 'chưa ghi khoản chi nào' : '', habits && `thường có ${habits}`];
    return `${day(clue.day)}: ${lines.filter(Boolean).join(', ')}`;
  }
  const { row, times } = clue;
  const what = `${day(row.date!)}: ${plain(row.description)} ${formatVND(row.amount)}, đúng bằng số lệch`;
  if (gap < 0) return `${what}. Đang ghi là ${DEFERRED_SOURCES[row.source!].label}, có thể đã trả ngay`;
  if (times > 1) return `${what}. Có ${times} dòng giống hệt, có thể ghi trùng`;
  return row.kind === 'saved'
    ? `${what}. Tiền này có thể vẫn nằm trong ba tài khoản`
    : `${what}. Có thể trả bằng thẻ hoặc ví trả sau mà quên gắn nhãn`;
}

export interface FundReport {
  before: FundCheck; now: FundCheck; result: FundResult; clues: Clue[];
  /** Nguồn còn số chưa trả đủ lớn để giải thích phần thiếu */
  maybePaid: [DeferredSource, number][];
  /** Nguồn có khoản trong kỳ mà chưa đặt lịch, nên bot không biết đã trả chưa */
  unscheduled: DeferredSource[];
  /** Tổng các khoản thiếu ngày */
  undated: number;
  /** Tháng có tổng từng khoản lệch với bảng tổng hợp */
  mismatched: string[];
}

export function fundText(r: FundReport): string {
  const { before, now, result: { previous, flow, cardPaid, expected, gap }, clues } = r;
  const signed = (n: number) => `${n > 0 ? '+' : ''}${formatVND(n)}`;
  const moves: [string, number][] = [
    ['Thu nhập', flow.income], ['Chi trả ngay', -flow.spend],
    ['Đầu tư, tiết kiệm', -flow.saved], ['Trả thẻ, ví trả sau', -cardPaid],
  ];
  const lines = [
    `🧮 <b>Kiểm quỹ ${date(before.day)} đến ${date(now.day)}</b>`,
    isMatch(gap)
      ? '✅ <b>Khớp sổ.</b>'
      : gap < 0
        ? `⚠️ <b>Lệch ${formatVND(-gap)}</b>: tiền thật ít hơn sổ, có thể quên ghi khoản chi.`
        : `⚠️ <b>Lệch ${formatVND(gap)}</b>: tiền thật nhiều hơn sổ, có thể quên ghi thu nhập hoặc ghi dư khoản chi.`,
    '', '<b>Số dư thật</b>', block(balanceRows(now)),
    '<b>Theo sổ</b>',
    block([
      [`Lần trước ${date(before.day)}`, formatVND(previous)],
      ...moves.filter(([, n]) => n !== 0).map(([l, n]): [string, string] => [l, signed(n)]),
      ['Phải còn', formatVND(expected)],
    ]),
  ];
  if (!isMatch(gap)) {
    if (clues.length) {
      lines.push('<b>Nên xem lại</b>', ...clues.map((c) => `• ${clueText(c, gap)}`));
    } else {
      lines.push('Không có ngày nào nổi bật. Bạn xem lịch sử giao dịch trong app để tìm.');
    }
    if (r.maybePaid.length) {
      const list = r.maybePaid.map(([s, n]) => `${DEFERRED_SOURCES[s].label} ${formatVND(n)}`).join(', ');
      lines.push(`• Sổ đang ghi chưa trả: ${list}. Nếu đã trả trước khi kiểm, bấm Đã trả hết trong /han rồi bấm Tính lại.`);
    }
  }
  if (r.unscheduled.length) {
    lines.push(`Chưa biết đã trả ${r.unscheduled.map((s) => DEFERRED_SOURCES[s].label).join(', ')} chưa, vì chưa đặt lịch trong /han.`);
  }
  if (r.undated) lines.push(`Chưa tính ${formatVND(r.undated)} của các khoản thiếu ngày.`);
  if (r.mismatched.length) {
    lines.push(`⚠️ ${r.mismatched.join(', ')}: cộng từng khoản không ra đúng bảng tổng hợp, nên số lệch có thể sai.`);
  }
  return lines.join('\n');
}
