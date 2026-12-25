import type { Env } from '../env';
import { answerCallback, sendMessage } from '../telegram/api';
import { loginButton, loginMessage } from '../telegram/web';
import { closeAllSessions, issueCode } from '../web/session';

/**
 * `/web` gửi mã đăng nhập, `/web thoat` (như `/thoat`) đăng xuất mọi thiết bị. Mã chỉ gửi vào chat riêng:
 * gõ lệnh trong nhóm mà bot trả mã vào nhóm là ai trong nhóm cũng vào được.
 */
export async function handleWebCommand(
  env: Env, chatId: number, fromId: number | undefined, args: string, origin: string,
): Promise<void> {
  if (/^(thoat|thoát)$/iu.test(args.normalize('NFC').trim())) {
    await logoutAll(env, chatId);
    return;
  }
  if (fromId !== chatId) {
    await sendMessage(env, chatId, '⚠️ Lệnh /web chỉ dùng trong chat riêng với bot.');
    return;
  }
  const code = await issueCode(env.DB, chatId);
  await sendMessage(env, chatId, loginMessage(code), loginButton(origin, code));
}

/** `/thoat`, `/web thoat` và nút dưới tin báo đăng nhập. */
export async function logoutAll(env: Env, chatId: number): Promise<void> {
  const n = await closeAllSessions(env.DB);
  await sendMessage(
    env, chatId,
    n ? `🚪 Đã đăng xuất ${n} thiết bị khỏi trang web. Gửi /web khi muốn vào lại.`
      : 'Không có thiết bị nào đang đăng nhập trang web.',
  );
}

export async function handleLogoutButton(env: Env, callbackId: string, chatId: number): Promise<void> {
  // Đăng xuất trước, trả lời nút sau: Telegram lỗi thì thiết bị lạ vẫn phải bị đá ra.
  await logoutAll(env, chatId);
  await answerCallback(env, callbackId, 'Đã đăng xuất');
}
