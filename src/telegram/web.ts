import type { OpenSession } from '../web/session';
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

export const logoutAllButton = (text = '🚪 Không phải tôi, đăng xuất tất cả') => ({
  inline_keyboard: [[{ text, callback_data: 'web:out' }]],
});

const first = (ua: string, table: [RegExp, string][]) =>
  table.find(([re]) => re.test(ua))?.[1] ?? 'không rõ';

/**
 * "Windows, Chrome · Hanoi, VN", chưa escape. User-Agent do bên kia tự khai nên chỉ nhận ra tên quen;
 * vị trí là Cloudflare đoán theo địa chỉ mạng.
 */
export function deviceOf(req: Request): string {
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
  return `${os}, ${browser}${place ? ` · ${place}` : ''}`;
}

const clock = (ms: number) => {
  const [, m, d, time] = /^\d+-(\d+)-(\d+)T(\d+:\d+)/.exec(new Date(ms + 7 * 3_600_000).toISOString())!;
  return `${time} ${d}/${m}`;
};

const MAX_LISTED = 20;

/** Trả lời `/web ls`. `justNowMs`: `lastSeen` trong khoảng này thì coi như đang dùng. */
export function sessionList(sessions: OpenSession[], now: number, justNowMs: number): string {
  if (!sessions.length) return 'Không có thiết bị nào đang đăng nhập trang web.';
  return [
    `🖥 <b>${sessions.length} thiết bị đang đăng nhập trang web</b>`,
    ...sessions.slice(0, MAX_LISTED).map((s, i) => [
      '',
      `<b>${i + 1}.</b> ${s.device ? esc(s.device) : 'Chưa rõ thiết bị, mở lại trang trên máy đó là bot biết'}`,
      `Đăng nhập ${clock(s.since)} · ${now - s.lastSeen <= justNowMs ? 'vừa dùng' : `dùng lần cuối ${clock(s.lastSeen)}`}`,
    ].join('\n')),
    ...(sessions.length > MAX_LISTED ? ['', `… và ${sessions.length - MAX_LISTED} thiết bị nữa.`] : []),
    '',
    'Vị trí đoán theo mạng ở lần dùng gần nhất, có thể lệch sang thành phố khác.',
  ].join('\n');
}

/** Báo mỗi lần có thiết bị cài vân tay. */
export function keyAlert(req: Request): string {
  return [
    '👆 <b>Vừa cài vân tay mở trang web</b>',
    esc(deviceOf(req)),
    'Không phải bạn thì bấm nút dưới: mọi thiết bị bị đăng xuất, mọi vân tay đã cài bị gỡ.',
  ].join('\n');
}

/** Báo mỗi lần có thiết bị đăng nhập. */
export function loginAlert(req: Request): string {
  return [
    '🔓 <b>Có thiết bị vừa đăng nhập trang web</b>',
    esc(deviceOf(req)),
    'Phiên này tự hết sau 7 ngày không dùng, lâu nhất 30 ngày. Không phải bạn thì bấm nút dưới.',
  ].join('\n');
}
