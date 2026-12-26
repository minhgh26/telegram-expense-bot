import type { Env } from '../env';
import { ensureQueueTables } from '../queue';
import { graphFetch } from './client';

/** Dài hơn mọi lượt ghi một khoản. Lượt chạy bị cắt giữa chừng thì lượt sau chờ tối đa chừng này. */
const LEASE_MS = 120_000;
const POLL_MS = 1000;

async function claim(db: D1Database, owner: string): Promise<boolean> {
  const now = Date.now();
  const r = await db.prepare(
    `INSERT INTO excel_lock (id, owner, expires) VALUES (1, ?, ?)
     ON CONFLICT(id) DO UPDATE SET owner = excluded.owner, expires = excluded.expires
     WHERE excel_lock.expires <= ? OR excel_lock.owner = excluded.owner`,
  ).bind(owner, now + LEASE_MS, now).run();
  return r.meta.changes > 0;
}

/**
 * Chạy `work` khi không còn lượt nào khác đang sửa Excel; `null` = chờ quá `waitMs` mà chưa tới lượt.
 * Sắp bảng làm mọi chỉ số dòng đổi chỗ, nên hai lượt cùng sửa thì lượt này có thể xoá dòng của lượt kia.
 *
 * `work` nhận một `env` có phiên Excel: mọi lệnh Graph đi qua nó dùng chung một phiên cho mỗi file.
 * `renew` gia hạn khoá trước mỗi khoản; `false` = khoá đã vào tay lượt khác, phải dừng.
 */
export async function withExcel<T>(
  env: Env, waitMs: number, work: (env: Env, renew: () => Promise<boolean>) => Promise<T>,
): Promise<T | null> {
  await ensureQueueTables(env.DB);
  const owner = crypto.randomUUID();
  for (let waited = 0; !await claim(env.DB, owner); waited += POLL_MS) {
    if (waited >= waitMs) return null;
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
  const excel: Env = { ...env, EXCEL_SESSIONS: new Map() };
  try {
    return await work(excel, () => claim(env.DB, owner));
  } finally {
    await closeSessions(excel);
    await env.DB.prepare('DELETE FROM excel_lock WHERE owner = ?').bind(owner).run()
      .catch((err) => console.error('chua nha duoc khoa Excel:', err));
  }
}

/** Đóng phiên để OneDrive lưu hết vào file ngay. Không đóng được thì phiên tự hết hạn. */
async function closeSessions(env: Env): Promise<void> {
  for (const [book, id] of env.EXCEL_SESSIONS!) {
    if (!id) continue;
    await graphFetch(env, `${book}/closeSession`, { method: 'POST', body: '{}' })
      .catch((err) => console.error('chua dong duoc phien Excel:', err));
  }
}
