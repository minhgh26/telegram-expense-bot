import type { Env } from '../env';

const api = (env: Env, method: string) =>
  `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`;

/** Trả về id của tin vừa gửi, `null` nếu gửi hỏng. */
export async function sendMessage(
  env: Env, chatId: number, html: string, replyMarkup?: unknown,
): Promise<number | null> {
  const res = await fetch(api(env, 'sendMessage'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text: html,
      parse_mode: 'HTML',
      ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
    }),
  });
  // Không ném lỗi: gửi tin thất bại không được phép làm hỏng luồng ghi đã thành công.
  if (!res.ok) {
    console.error('sendMessage that bai:', res.status, await res.text());
    return null;
  }
  const { result } = (await res.json()) as { result?: { message_id?: number } };
  return result?.message_id ?? null;
}

/** Sửa tin đã gửi. Bỏ trống `replyMarkup` thì nút dưới tin biến mất. */
export async function editMessage(
  env: Env, chatId: number, messageId: number, html: string, replyMarkup?: unknown,
): Promise<void> {
  await callTelegram(env, 'editMessageText', {
    chat_id: chatId, message_id: messageId, text: html, parse_mode: 'HTML',
    ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
  });
}

/** Chỉ thay nút dưới tin, giữ nguyên chữ. Bỏ trống `replyMarkup` thì gỡ nút. */
export async function editButtons(
  env: Env, chatId: number, messageId: number, replyMarkup?: unknown,
): Promise<void> {
  await callTelegram(env, 'editMessageReplyMarkup', {
    chat_id: chatId, message_id: messageId,
    ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
  });
}

/** Trả `false`, không ném, khi Telegram từ chối: lúc sửa tin thì Excel đã được sửa xong. */
export async function callTelegram(env: Env, method: string, body: unknown): Promise<boolean> {
  const res = await fetch(api(env, method), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) console.error(`${method} that bai:`, res.status, await res.text());
  return res.ok;
}

/** Gửi ảnh kèm chú thích. Trả về false khi Telegram không nhận, để người gọi trả lời bằng chữ. */
export async function sendPhoto(
  env: Env, chatId: number, png: Blob, caption: string,
): Promise<boolean> {
  const form = new FormData();
  form.set('chat_id', String(chatId));
  form.set('caption', caption);
  form.set('parse_mode', 'HTML');
  form.set('photo', png, 'bieu-do.png');
  try {
    const res = await fetch(api(env, 'sendPhoto'), { method: 'POST', body: form });
    if (res.ok) return true;
    console.error('sendPhoto that bai:', res.status, await res.text());
  } catch (err) {
    console.error('sendPhoto that bai:', err);
  }
  return false;
}

export async function answerCallback(env: Env, id: string, text?: string): Promise<void> {
  await fetch(api(env, 'answerCallbackQuery'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ callback_query_id: id, ...(text ? { text } : {}) }),
  });
}
