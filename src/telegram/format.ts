import { DEFERRED_SOURCES, type DeferredSource } from '../config';
import type { NoteConfig } from '../note';
import type { VNDate } from '../parse/date';
import type { MonthSummary, Spending } from '../graph/month';
import type { Totals } from '../graph/totals';
import type { VNMonth } from '../parse/month';

export const formatVND = (n: number): string =>
  `${Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')}đ`;

export const dm = (d: VNDate) => `${String(d.d).padStart(2, '0')}/${String(d.m).padStart(2, '0')}`;

export const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Căn phải cột số trong khối <pre> để dễ đọc trên điện thoại. */
export function alignedRows(rows: [string, string][]): string {
  if (!rows.length) return '(chưa có khoản nào)';
  const labelW = Math.max(...rows.map((r) => r[0].length));
  const valueW = Math.max(...rows.map((r) => r[1].length));
  return rows.map(([l, v]) => `${l.padEnd(labelW)}  ${v.padStart(valueW)}`).join('\n');
}

/** Một khoản trên một dòng, đã thoát HTML: `phở · 50.000đ · 10/08 → Ăn uống sinh hoạt`. */
export function entryLine(
  e: { description: string; amount: number; date: VNDate; label: string },
  /** Năm hiện tại. Khoản thuộc năm khác thì hiện cả năm, để thấy ngay nó vào file nào. */
  currentYear: number,
): string {
  const year = e.date.y === currentYear ? '' : `/${e.date.y}`;
  return `${esc(e.description)} · ${formatVND(e.amount)} · ${dm(e.date)}${year} → ${esc(e.label)}`;
}

export function confirmation(
  e: {
    description: string; amount: number; date: VNDate; label: string;
    source: DeferredSource | null;
  },
  t: Totals,
  isToday: boolean,
  currentYear: number,
): string {
  const year = e.date.y === currentYear ? '' : `/${e.date.y}`;
  const head = [`✅ ${entryLine(e, currentYear)}`];

  if (e.source) {
    const { emoji, label: sourceLabel } = DEFERRED_SOURCES[e.source];
    head.push(`${emoji} ${sourceLabel}`);
  }

  const body = alignedRows([
    [`${e.label} (T${e.date.m}${year})`, formatVND(t.categoryMonth)],
    // Khi ghi lùi ngày, dòng giữa phải là tổng của NGÀY ĐÓ, không phải hôm nay —
    // nếu không, con số hiện ra sẽ không chứa khoản vừa ghi.
    [isToday ? 'Hôm nay' : `Ngày ${dm(e.date)}${year}`, formatVND(t.today)],
    [`Tổng chi T${e.date.m}${year}`, formatVND(t.monthSpend)],
  ]);
  return `${head.join('\n')}\n\n<pre>${esc(body)}</pre>`;
}

/** Tháng của năm khác năm hiện tại thì hiện cả năm. */
export const monthName = ({ y, m }: VNMonth, currentYear: number): string =>
  `tháng ${m}${y === currentYear ? '' : `/${y}`}`;

const signedVND = (n: number): string => `${n > 0 ? '+' : ''}${formatVND(n)}`;

/**
 * Phần so sánh của `/thang`. `partial` khác null nghĩa là hai vế chỉ tính đến hết ngày `day`;
 * `undated` là tổng các khoản thiếu ngày nên không xếp được vào mốc đó; `byCategory` false
 * nghĩa là không chắc khoản nào thuộc nhóm nào, chỉ so tổng chi.
 */
export function comparisonText(
  now: Spending, base: Spending, baseName: string,
  partial: { day: number; undated: number; byCategory: boolean } | null,
): string {
  const diff = now.total - base.total;
  const percent = base.total > 0 ? ` (${diff > 0 ? '+' : ''}${Math.round((diff / base.total) * 100)}%)` : '';
  const verdict = diff === 0
    ? 'bằng nhau'
    : `${diff > 0 ? 'tăng' : 'giảm'} ${formatVND(Math.abs(diff))}${percent}`;

  const rows = [...new Set([...now.byCategory.keys(), ...base.byCategory.keys()])]
    .map((label): [string, number] =>
      [label, (now.byCategory.get(label) ?? 0) - (base.byCategory.get(label) ?? 0)])
    .filter(([, d]) => Math.round(d) !== 0)
    .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
    .map(([label, d]): [string, string] => [label, signedVND(d)]);

  const scope = partial ? `, tính đến hết ngày ${partial.day}` : '';
  const lines = [
    `<b>So với ${baseName}${scope}</b>`,
    `Tổng chi ${verdict}: ${formatVND(base.total)} → ${formatVND(now.total)}`,
  ];
  if (partial && !partial.byCategory) {
    lines.push('Không tách được chênh lệch theo nhóm: các bảng nhóm không khớp bảng tổng hợp.');
  } else if (rows.length) {
    lines.push(`<pre>${alignedRows(rows)}</pre>`);
  }
  if (partial && partial.undated > 0) {
    lines.push(`Không tính ${formatVND(partial.undated)} của các khoản thiếu ngày.`);
  }
  return lines.join('\n');
}

/** Tin trả lời `/thang`. */
export function monthText(s: MonthSummary, name: string, comparison: string): string {
  const deferred = s.bySource.reduce((sum, [, amount]) => sum + amount, 0);
  const sources = s.bySource.length
    ? `<pre>${alignedRows([
      ...s.bySource.map(([source, amount]): [string, string] =>
        [DEFERRED_SOURCES[source].label, formatVND(amount)]),
      ['Trả ngay', formatVND(s.total - deferred)],
    ])}</pre>`
    : 'Không có khoản nào trả bằng thẻ hoặc ví trả sau.';

  return [
    `<b>${name.charAt(0).toUpperCase()}${name.slice(1)}</b>`,
    `<pre>${alignedRows(s.rows.map(([label, v]) => [label, formatVND(v)]))}</pre>`,
    `<b>Tổng chi: ${formatVND(s.total)}</b>`,
    `Thu nhập: ${formatVND(s.income)}`,
    '',
    '<b>Theo thẻ và ví</b>',
    sources,
    '',
    comparison,
  ].join('\n');
}

export function helpText(note: NoteConfig): string {
  const codes = Object.entries(note.shortcodes).map(([k, v]) => `${k} = ${v}`).join(' · ');
  return [
    '<b>Cú pháp</b>',
    '<code>/lệnh [ngày] mô tả số_tiền</code>',
    '',
    '<b>Lệnh ghi</b>',
    '/food /eat_out /transport /force /other /other_expense /income /invest /saving',
    '',
    '<b>Số tiền</b>',
    '40k · 1tr · 1tr5 · 1.5tr · 40.000 · 40000',
    'Số trần: 40 → 40.000đ · từ 1000–9999 bot sẽ hỏi lại',
    '',
    '<b>Ngày</b>',
    'bỏ trống = hôm nay · hqua · hkia · 5/8 · 8/8/2026',
    '',
    '<b>Nguồn trả sau</b>',
    'Thêm một token, đặt đâu trong câu cũng được: <code>/food ăn trưa 40k spl</code>',
    ...Object.entries(DEFERRED_SOURCES).map(
      ([token, s]) => `<code>${token}</code> ${s.emoji} ${s.label}`,
    ),
    '',
    '<b>Lệnh khác</b>',
    '/undo /today /thang /han /quy /bieudo /nam /web /saoluu /reauth /help',
    'Dưới mỗi tin ✅ có nút Hoàn tác, Đổi nhóm, Sửa tiền.',
    '<code>/saoluu</code> sao lưu file Excel và tìm dòng nghi trùng (tự chạy 8h sáng thứ Hai)',
    '',
    '<b>Xem tháng</b>',
    '<code>/thang</code> tháng này · <code>/thang 11</code> tháng cũ · '
    + '<code>/thang 12/2026</code> kèm năm',
    '<code>/thang 11 8</code> so tháng 11 với tháng 8 (bỏ trống = so với tháng liền trước)',
    '',
    '<b>Nhắc trả thẻ và ví</b>',
    '<code>/han</code> số chưa trả · <code>/han hsbc 7 22</code> chốt ngày 7, hạn trả ngày 22 · '
    + '<code>/han hsbc 7 55 ngày</code> chốt ngày 7, miễn lãi 55 ngày · '
    + '<code>/han hsbc tat</code> thôi nhắc',

    '',
    '<b>Kiểm quỹ</b>',
    '<code>/quy 5tr2 1tr 300k</code> số dư thật của Timo, MBBank, ZaloPay · <code>/quy tat</code> thôi nhắc',
    '',
    '<b>Biểu đồ</b>',
    '<code>/bieudo</code> tháng này theo nhóm · <code>/bieudo 11</code> tháng cũ',
    '<code>/bieudo nam</code> năm nay theo tháng · <code>/bieudo 2026</code> năm khác',
    '',
    '<b>Trang web</b>',
    '<code>/web</code> lấy mã đăng nhập · <code>/web ls</code> xem thiết bị đang đăng nhập',
    '<code>/web thoat all</code> đăng xuất mọi thiết bị',
    '',
    '<b>Tổng kết năm</b>',
    '<code>/nam</code> năm nay · <code>/nam 2026</code> năm cũ',
    '',
    `<b>Mã viết tắt</b>\n${esc(codes || '(chưa có)')}`,
  ].join('\n');
}

export function reauthPrompt(authorizeUrl: string): string {
  return [
    '🔑 <b>Cấp quyền lại OneDrive</b>',
    '',
    `Mở link này và đăng nhập: ${esc(authorizeUrl)}`,
    '',
    'Xong bước đăng nhập, bot tự lấy quyền về — không cần gửi lại /reauth.',
  ].join('\n');
}

/**
 * Đăng nhập xong nhưng chưa tới lượt đổi thử (`adoptChainIfUsable`): Microsoft
 * từ chối redirect, hoặc chính bước đổi `code` lấy token thất bại. Khác
 * `reauthUnusable` — ở đây chưa từng có token nào để mà giữ hay ghi đè.
 */
export function reauthCodeFailed(error: string): string {
  return [
    '⚠️ Đăng nhập không hoàn tất, chưa đổi được quyền.',
    '',
    'Microsoft trả lời:',
    `<code>${esc(error)}</code>`,
    '',
    'Gửi /reauth trong Telegram để lấy link mới.',
  ].join('\n');
}

/**
 * Trả refresh token mới ra chat để chép tay vào .dev.vars.
 *
 * D1 của Worker và .dev.vars là hai người giữ trên cùng một chuỗi token
 * (xem GLOSSARY.md), nên bên nào dùng trước là bên kia chết. Dòng cảnh báo cuối
 * là cái giá đã biết và đã chọn của cách làm này.
 */
export function reauthDone(refreshToken: string): string {
  return [
    '✅ Đã cấp quyền lại. Bot ghi được rồi.',
    '',
    'Refresh token mới — chép vào <code>.dev.vars</code> để scripts chạy được:',
    `<code>${esc(refreshToken)}</code>`,
    '',
    '⚠️ Chạy bất kỳ script nào cũng làm token phía bot chết theo. Lúc đó gửi /reauth lần nữa.',
  ].join('\n');
}

/** Gửi sau `reauthDone` khi còn khoản nằm chờ trong hàng đợi ghi lại. */
export const reauthPending = (count: number): string =>
  `⏳ Có ${count} khoản đang chờ. Bot bắt đầu tự ghi trong khoảng 5 phút nữa và báo từng khoản, `
  + 'bạn không phải gõ lại.';

/**
 * Cấp quyền xong nhưng chuỗi mới không đổi được: nói thẳng, kèm nguyên văn mã
 * lỗi để còn chẩn đoán.
 *
 * `keptChain` là kho token có chuỗi cũ để giữ lại hay không. Kho trống mà vẫn
 * hứa "bot ghi bình thường" là đúng cái kiểu trấn an sai ticket này đang dẹp:
 * lúc đó bot KHÔNG ghi được, và /reauth là đường dựng lại duy nhất.
 */
export function reauthUnusable(error: string, keptChain: boolean): string {
  return [
    '⚠️ Đã cấp quyền, nhưng chuỗi token mới không đổi được.',
    keptChain
      ? 'Chuỗi cũ trong kho được <b>giữ nguyên</b> — còn sống thì bot vẫn ghi bình thường.'
      : 'Kho token vẫn trống, <b>bot chưa ghi được</b>. Gửi /reauth để thử lại.',
    '',
    'Microsoft trả lời:',
    `<code>${esc(error)}</code>`,
  ].join('\n');
}
