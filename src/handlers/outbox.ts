import { MAX_ATTEMPTS, bumpOutbox, dropOutbox, dueOutbox, isQueued } from '../db';
import type { Env } from '../env';
import { AuthExpiredError } from '../graph/auth';
import { loadNote } from '../note';
import { decodeStoredEntry, expandShortcodes } from '../parse/message';
import { sendMessage } from '../telegram/api';
import { esc } from '../telegram/format';
import { describeEntry, performWrite, type ExactEntry } from './write';

/**
 * Mỗi khoản tốn khoảng 8–10 lệnh gọi ra ngoài, mà gói miễn phí của Cloudflare chỉ cho 50 lệnh
 * mỗi lượt chạy. Lượt sau (5 phút) ghi tiếp phần còn lại.
 */
const PER_RUN = 4;

/** Chạy theo Cron mỗi 5 phút: thử ghi lại các khoản đã nhận nhưng chưa vào Excel. */
export async function drainOutbox(env: Env): Promise<void> {
  const items = await dueOutbox(env.DB, PER_RUN);
  for (const it of items) {
    let entry: ExactEntry | null = null;
    try {
      // /undo có thể vừa bỏ khoản này trong lúc các khoản trước nó đang được ghi.
      if (!(await isQueued(env.DB, it.id))) continue;
      entry = decodeStoredEntry<ExactEntry>(it.payloadJson);
      if (entry.unexpanded) {
        const { shortcodes } = await loadNote(env);
        entry = { ...entry, description: expandShortcodes(entry.description, shortcodes) };
      }
      await performWrite(env, it.chatId, entry);
      await dropOutbox(env.DB, it.id);
    } catch (err) {
      // Mất xác thực thì mọi khoản còn lại cũng hỏng y hệt. Dừng cả vòng và KHÔNG
      // tăng attempts: thử ghi khi bot không có quyền không đáng tính là một lần thử.
      // Không có nó thì một ngày mất quyền đủ đốt sạch 20 lượt và vứt khoản đi thật.
      if (err instanceof AuthExpiredError) return;
      const msg = err instanceof Error ? err.message : String(err);
      await bumpOutbox(env.DB, it.id, msg);
      // Sau 20 lần thất bại thì báo người dùng một lần rồi thôi thử.
      if (it.attempts + 1 >= MAX_ATTEMPTS) {
        await sendMessage(
          env, it.chatId,
          `❌ Bot đã thử ${MAX_ATTEMPTS} lần mà chưa ghi được khoản này và sẽ không thử nữa:\n`
          + `${entry ? describeEntry(entry) : `<code>${esc(it.payloadJson)}</code>`}\n\n`
          + `Bạn gõ lại hoặc ghi tay vào Excel giúp. Lỗi: <code>${esc(msg.slice(0, 200))}</code>`,
        );
      }
    }
  }
}
