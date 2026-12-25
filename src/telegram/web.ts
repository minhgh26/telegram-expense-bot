import { esc } from './format';

/** Địa chỉ trang, kèm mã sau dấu #: phần sau # không bao giờ được trình duyệt gửi lên máy chủ. */
export const loginMessage = (code: string): string => [
  '🔐 <b>Mã đăng nhập trang web</b>',
  `<code>${code}</code>  (chạm để chép)`,
  '',
  'Dùng một lần, hết hạn sau 5 phút. Đừng gửi mã này cho ai.',
  'Lần đầu: bấm nút dưới, chọn mở bằng Chrome rồi bấm Đăng nhập. '
  + 'Đã cài lên màn hình chính thì mở biểu tượng và dán mã vào.',
].join('\n');

export const loginButton = (origin: string, code: string) => ({
  inline_keyboard: [[{ text: 'Mở trang web', url: `${origin}/web#ma-${code}` }]],
});

export const logoutAllButton = () => ({
  inline_keyboard: [[{ text: '🚪 Không phải tôi, đăng xuất tất cả', callback_data: 'web:out' }]],
});

const first = (ua: string, table: [RegExp, string][]) =>
  table.find(([re]) => re.test(ua))?.[1] ?? 'không rõ';

/** Báo mỗi lần có thiết bị đăng nhập. User-Agent do bên kia tự khai nên chỉ nhận ra tên quen. */
export function loginAlert(req: Request): string {
  const ua = req.headers.get('user-agent') ?? '';
  const os = first(ua, [
    [/Android/, 'Android'], [/iPhone|iPad/, 'iPhone/iPad'], [/Windows/, 'Windows'],
    [/Mac OS/, 'Mac'], [/Linux/, 'Linux'],
  ]);
  const browser = first(ua, [
    [/Edg/, 'Edge'], [/SamsungBrowser/, 'Samsung Internet'], [/Firefox/, 'Firefox'],
    [/; wv\)/, 'trình duyệt trong app'], [/Chrome/, 'Chrome'], [/Safari/, 'Safari'],
  ]);
  const cf = req.cf as { city?: unknown; country?: unknown } | undefined;
  const place = [cf?.city, cf?.country].filter((s) => typeof s === 'string' && s).join(', ');
  return [
    '🔓 <b>Có thiết bị vừa đăng nhập trang web</b>',
    `${os}, ${browser}${place ? ` · ${esc(place)}` : ''}`,
    'Phiên này tự hết sau 7 ngày không dùng, lâu nhất 30 ngày. Không phải bạn thì bấm nút dưới.',
  ].join('\n');
}
