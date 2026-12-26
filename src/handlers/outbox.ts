import type { Env } from '../env';
import { withExcel } from '../graph/excel';
import { countQueued, nextQueued } from '../queue';
import { processQueued } from './write';

export interface DrainOptions {
  /** Chờ tới lượt sửa Excel bao lâu. */
  waitMs: number;
  /** Không bắt đầu khoản mới sau chừng này kể từ lúc gọi. */
  startWithinMs: number;
  /** Chỉ khoản chưa hỏng lần nào. Khoản đã hỏng chỉ cron 5 phút thử lại, để 20 lần thử trải ra đủ lâu. */
  fresh: boolean;
}

/**
 * Chạy sau khi đã trả lời. Cloudflare cắt phần chạy nền sau 30 giây, nên muộn quá thì không bắt đầu:
 * khoản để lại cho lượt đang ghi, cho trang web, hoặc cho cron. Bị cắt giữa chừng cũng không sai,
 * xem `before` ở src/queue.ts.
 */
export const SOON: DrainOptions = { waitMs: 12_000, startWithinMs: 14_000, fresh: true };
/** Trang web giữ kết nối chờ nên không bị cắt sau 30 giây, nhưng nó tự bỏ sau 60 giây. */
export const WHILE_CONNECTED: DrainOptions = { waitMs: 20_000, startWithinMs: 30_000, fresh: true };
/** Lượt phút trước chưa xong thì chờ để ghi tiếp ngay sau nó. */
export const EVERY_MINUTE: DrainOptions = { waitMs: 55_000, startWithinMs: Infinity, fresh: true };
export const CRON: DrainOptions = { waitMs: 60_000, startWithinMs: Infinity, fresh: false };

/**
 * Mỗi khoản tốn khoảng 10–12 lệnh gọi ra ngoài, mà gói miễn phí của Cloudflare chỉ cho 50 lệnh
 * mỗi lượt chạy. Lượt sau ghi tiếp phần còn lại.
 */
const PER_RUN = 4;

/** Chuyển các khoản đang chờ vào Excel, lần lượt theo thứ tự nhận. */
export async function drainQueue(env: Env, o: DrainOptions): Promise<void> {
  const began = Date.now();
  if (!await countQueued(env.DB, o.fresh)) return;
  await withExcel(env, o.waitMs, async (excel, renew) => {
    let last = 0;
    for (let n = 0; n < PER_RUN && Date.now() - began < o.startWithinMs; n++) {
      // Lấy từng khoản một: khoản trước nó có thể vừa bị /undo bỏ, và khoản mới gõ thì được ghi luôn.
      const it = await nextQueued(env.DB, last, o.fresh);
      if (!it || (n > 0 && !await renew())) return;
      last = it.id;
      const result = await processQueued(excel, it);
      if (result === 'no-auth' || (result === 'failed' && o.fresh)) return;
    }
  });
}
