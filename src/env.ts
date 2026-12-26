export interface Env {
  DB: D1Database;
  /** Workers AI: so nghĩa hai mô tả, đọc ảnh biên lai. Thiếu thì bot vẫn chạy, chỉ bỏ hai việc đó. */
  AI?: Ai;
  MS_CLIENT_ID: string;
  /** File của năm `WORKBOOK_YEAR`. */
  DRIVE_ITEM_ID: string;
  /** File của các năm sau, mỗi năm một secret: `DRIVE_ITEM_ID_2027`, `DRIVE_ITEM_ID_2028`... */
  [key: `DRIVE_ITEM_ID_${number}`]: string | undefined;
  TELEGRAM_BOT_TOKEN: string;
  TELEGRAM_SECRET: string;
  ALLOWED_CHAT_ID: string;
  /** Chỉ có trong `withExcel`: phiên Excel đang mở của từng file, `null` = không mở được. */
  EXCEL_SESSIONS?: Map<string, string | null>;
}

/**
 * `ALLOWED_CHAT_ID` là danh sách id cách nhau bằng dấu phẩy; bỏ khoảng trắng và phần rỗng.
 * Secret chưa đặt (runtime là undefined dù kiểu nói string) → danh sách rỗng, không ai được vào.
 */
export const allowedChatIds = (env: Env): string[] =>
  (env.ALLOWED_CHAT_ID ?? '').split(',').map((s) => s.trim()).filter(Boolean);
