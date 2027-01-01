import { allowedChatIds, type Env } from './env';
import { OAUTH_CALLBACK_PATH } from './graph/pkce';
import { weeklyBackup } from './handlers/backup';
import { remindDue } from './handlers/due';
import { remindFund } from './handlers/fund';
import { reportExcelChanges, syncBooks } from './handlers/sync';
import { handleOAuthCallback } from './handlers/oauthCallback';
import { CRON, drainQueue, EVERY_MINUTE, SOON } from './handlers/outbox';
import { countQueued, ensureQueueTables } from './queue';
import { handleUpdate, type TelegramUpdate } from './router';
import { registerMenu } from './telegram/menu';
import { handleWeb, isWebPath } from './web/server';
import { readDueSlips } from './web/slips';

export default {
  async fetch(req: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);

    // Đích redirect của Microsoft sau khi đăng nhập xong ở /authorize — không
    // qua webhook Telegram nên không có secret header nào để kiểm ở đây, xem
    // handleOAuthCallback.
    if (req.method === 'GET' && url.pathname === OAUTH_CALLBACK_PATH) {
      return handleOAuthCallback(env, url);
    }

    // Trang web có khoá riêng (cookie phiên), không dùng secret của Telegram.
    if (isWebPath(url.pathname)) return handleWeb(req, env, ctx);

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
    // Trả lời Telegram trước rồi mới ghi Excel: Telegram giữ tin kế tiếp của chat này tới khi có trả lời.
    const drain = drainQueue(env, SOON).catch((err) => console.error('drainQueue', err));
    if (ctx) ctx.waitUntil(drain); else await drain;
    return new Response('ok');
  },

  async scheduled(ctrl: ScheduledController, env: Env): Promise<void> {
    // Lịch mỗi phút: ghi khoản mới; không có thì đọc nốt ảnh biên lai; không có nữa thì xem Excel có bị
    // sửa tay không. Mỗi lượt chỉ làm một việc vì giới hạn 50 lệnh gọi. Mọi việc khác giữ nhịp 5 phút.
    if (ctrl.cron === '* * * * *') {
      try {
        await ensureQueueTables(env.DB);
        if (await countQueued(env.DB, true)) await drainQueue(env, EVERY_MINUTE);
        else if (!await readDueSlips(env).catch((err) => { console.error('readDueSlips', err); return false; })) {
          await syncBooks(env);
          await reportExcelChanges(env);
        }
      } catch (err) {
        console.error('luot moi phut:', err);
      }
      return;
    }
    // Hàng đợi trước, để bản sao lưu chứa cả khoản vừa ghi lại được.
    try {
      await drainQueue(env, CRON);
    } catch (err) {
      console.error('drainQueue', err);
    }
    // Trước sao lưu: sao lưu lỗi không được làm mất tin nhắc.
    try {
      await remindDue(env);
    } catch (err) {
      console.error('remindDue', err);
    }
    try {
      await remindFund(env);
    } catch (err) {
      console.error('remindFund', err);
    }
    await weeklyBackup(env, ctrl.scheduledTime);
    await registerMenu(env);
  },
} satisfies ExportedHandler<Env>;
