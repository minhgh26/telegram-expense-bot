import type { Env } from '../env';

const api = (env: Env, method: string) =>
  `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`;

export async function sendMessage(
  env: Env, chatId: number, html: string, replyMarkup?: unknown,
): Promise<void> {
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
  if (!res.ok) console.error('sendMessage that bai:', res.status, await res.text());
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
