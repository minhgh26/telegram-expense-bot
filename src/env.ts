export interface Env {
  DB: D1Database;
  MS_CLIENT_ID: string;
  /** File của năm `WORKBOOK_YEAR`. */
  DRIVE_ITEM_ID: string;
  /** File của các năm sau, mỗi năm một secret: `DRIVE_ITEM_ID_2027`, `DRIVE_ITEM_ID_2028`... */
  [key: `DRIVE_ITEM_ID_${number}`]: string | undefined;
  TELEGRAM_BOT_TOKEN: string;
  TELEGRAM_SECRET: string;
  ALLOWED_CHAT_ID: string;
}
