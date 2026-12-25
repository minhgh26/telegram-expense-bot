import { allowedChatIds, type Env } from './env';
import { OAUTH_CALLBACK_PATH } from './graph/pkce';
import { remindDue } from './handlers/due';
import { handleOAuthCallback } from './handlers/oauthCallback';
import { drainOutbox } from './handlers/outbox';
import { handleUpdate, type TelegramUpdate } from './router';

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);

    // Đích redirect của Microsoft sau khi đăng nhập xong ở /authorize — không
    // qua webhook Telegram nên không có secret header nào để kiểm ở đây, xem
    // handleOAuthCallback.
    if (req.method === 'GET' && url.pathname === OAUTH_CALLBACK_PATH) {
      return handleOAuthCallback(env, url);
    }

    if (req.method !== 'POST') return new Response('ok');

    // Lớp khoá 1: chỉ Telegram mới biết secret này.
    if (req.headers.get('x-telegram-bot-api-secret-token') !== env.TELEGRAM_SECRET) {
      return new Response('forbidden', { status: 403 });
    }

    let update: TelegramUpdate;
    try {
      update = await req.json<TelegramUpdate>();
    } catch {
      return new Response('ok');
    }

    // Lớp khoá 2: chỉ các tài khoản được phép. Người lạ không nhận được phản hồi nào.
    const from = update.message?.from?.id ?? update.callback_query?.from.id;
    if (!allowedChatIds(env).includes(String(from))) return new Response('ok');

    // Luôn trả 200, kể cả khi xử lý lỗi — mã khác sẽ khiến Telegram gửi lại liên tục.
    try {
      await handleUpdate(env, update, url.origin);
    } catch (err) {
      console.error('handleUpdate', err);
    }
    return new Response('ok');
  },

  async scheduled(_ctrl: ScheduledController, env: Env): Promise<void> {
    // Ghi lại trước, nhắc sau: số cần trả gồm cả khoản vừa ghi lại được.
    try { await drainOutbox(env); } catch (err) { console.error('drainOutbox', err); }
    try { await remindDue(env); } catch (err) { console.error('remindDue', err); }
  },
} satisfies ExportedHandler<Env>;
