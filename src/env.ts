export interface Env {
  DB: D1Database;
  MS_CLIENT_ID: string;
  DRIVE_ITEM_ID: string;
  TELEGRAM_BOT_TOKEN: string;
  TELEGRAM_SECRET: string;
  ALLOWED_CHAT_ID: string;
}

/**
 * `ALLOWED_CHAT_ID` là danh sách id cách nhau bằng dấu phẩy; bỏ khoảng trắng và phần rỗng.
 * Secret chưa đặt (runtime là undefined dù kiểu nói string) → danh sách rỗng, không ai được vào.
 */
export const allowedChatIds = (env: Env): string[] =>
  (env.ALLOWED_CHAT_ID ?? '').split(',').map((s) => s.trim()).filter(Boolean);
