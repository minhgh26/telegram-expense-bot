import { AuthExpiredError } from '../graph/auth';

/**
 * Tin báo khi một lệnh (`/today`, `/thang`, `/undo`) không làm được vì OneDrive.
 * `what` là việc chưa làm được, đã thoát HTML nếu chứa chữ người dùng gõ.
 */
export const failureText = (err: unknown, what: string, command: string): string =>
  err instanceof AuthExpiredError
    ? `🔑 Hết quyền OneDrive nên ${what}. Gửi /reauth để cấp quyền lại, rồi gõ lại ${command}.`
    : `⚠️ OneDrive đang lỗi nên ${what}. Bạn gõ lại ${command} sau ít phút.`;
