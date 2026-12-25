import type { Env } from '../env';
import { answerCallback, sendMessage } from '../telegram/api';
import { loginButton, loginMessage, logoutAllButton, sessionList } from '../telegram/web';
import { TOUCH_EVERY_MS, closeAllSessions, issueCode, listSessions } from '../web/session';

/**
 * `/web` gửi mã đăng nhập, `/web thoat all` đăng xuất mọi thiết bị (thiếu `all` cũng vậy:
 * lúc vội thì thà thoát hết còn hơn không thoát), `/web ls` liệt kê thiết bị. Mã và danh sách chỉ gửi vào chat riêng:
 * gõ lệnh trong nhóm mà bot trả mã vào nhóm là ai trong nhóm cũng vào được.
 */
export async function handleWebCommand(
  env: Env, chatId: number, fromId: number | undefined, args: string, origin: string,
): Promise<void> {
  const arg = args.normalize('NFC').trim();
  if (/^(thoat|thoát)(\s+all)?$/iu.test(arg)) {
    await logoutAll(env, chatId);
    return;
  }
  const list = /^ls$/i.test(arg);
  if (arg && !list) {
    await sendMessage(
      env, chatId,
      '⚠️ Gõ <code>/web</code> để lấy mã đăng nhập, <code>/web ls</code> để xem thiết bị đang đăng nhập, <code>/web thoat all</code> để đăng xuất mọi thiết bị.',
    );
    return;
  }
  if (fromId !== chatId) {
    await sendMessage(env, chatId, '⚠️ Lệnh /web chỉ dùng trong chat riêng với bot.');
    return;
  }
  if (list) {
    const sessions = await listSessions(env);
    await sendMessage(
      env, chatId, sessionList(sessions, Date.now(), TOUCH_EVERY_MS),
      sessions.length ? logoutAllButton('🚪 Đăng xuất tất cả') : undefined,
    );
    return;
  }
  const code = await issueCode(env.DB, chatId);
  await sendMessage(env, chatId, loginMessage(code), loginButton(origin, code));
}

/** `/web thoat all` và nút dưới tin báo đăng nhập. */
async function logoutAll(env: Env, chatId: number): Promise<void> {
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
