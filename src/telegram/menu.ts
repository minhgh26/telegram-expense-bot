import type { Env } from '../env';
import { callTelegram } from './api';

/** Menu "/" trong Telegram. Thêm lệnh mới thì thêm vào đây, bot tự đăng ký sau khi deploy. */
export const MENU: readonly (readonly [command: string, description: string])[] = [
  ['food', 'Ăn uống sinh hoạt'],
  ['eat_out', 'Ăn ngoài'],
  ['transport', 'Phương tiện di chuyển'],
  ['force', 'Chi tiêu bắt buộc'],
  ['other', 'Linh tinh'],
  ['other_expense', 'Chi tiêu khác'],
  ['income', 'Thu nhập'],
  ['invest', 'Đầu tư'],
  ['saving', 'Tiết kiệm'],
  ['undo', 'Hoàn tác khoản vừa ghi'],
  ['today', 'Xem chi tiêu hôm nay'],
  ['thang', 'Xem một tháng, so với tháng trước (vd. /thang 11)'],
  ['bieudo', 'Ảnh biểu đồ chi tiêu (vd. /bieudo 11, /bieudo nam)'],
  ['nam', 'Tổng kết năm (vd. /nam 2026)'],
  ['han', 'Số chưa trả của thẻ và ví, đặt ngày nhắc'],
  ['quy', 'Kiểm quỹ: so số dư thật với sổ (vd. /quy 5tr2 1tr 300k)'],
  ['web', 'Mở trang web (/web ls: xem thiết bị, /web thoat all: đăng xuất hết)'],
  ['saoluu', 'Sao lưu file Excel và tìm dòng nghi trùng'],
  ['reauth', 'Cấp quyền lại OneDrive'],
  ['help', 'Hướng dẫn cú pháp'],
];

let registered = false;

/**
 * Đăng ký menu một lần cho mỗi lần Worker khởi động. Deploy luôn khởi động lại Worker, nên
 * menu mới lên ở nhịp cron kế tiếp. Lỗi thì nhịp sau thử lại. Không ném.
 */
export async function registerMenu(env: Env): Promise<void> {
  if (registered) return;
  try {
    registered = await callTelegram(env, 'setMyCommands', {
      commands: MENU.map(([command, description]) => ({ command, description })),
    });
  } catch (err) {
    console.error('dang ky menu that bai:', err);
  }
}
