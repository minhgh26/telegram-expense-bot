import type { CategoryKey, DeferredSource } from '../config';
import type { Env } from '../env';
import { acceptEntry } from '../handlers/write';
import { noteAtHand } from '../note';
import { vnToday } from '../parse/date';
import { DEFERRED_ALLOWED } from '../parse/message';
import { ENTRY_ID, readEntry } from './entry';
import { JPEG, readPhoto } from './photo';
import { ensureWebTables } from './session';

/**
 * Tờ biên lai gửi vào trong ngày, nằm chờ người dùng xem lại rồi mới thành khoản. Chưa xác nhận thì
 * chưa có gì trong Excel. Ảnh nằm trong D1 tới lúc xác nhận hoặc xoá — xem docs/adr/0004.
 */
const MAX_WAITING = 100;
const MAX_THUMB = 20_000;
const MAX_TRIES = 3;
/** Lượt đọc bị cắt giữa chừng thì sau chừng này lượt khác được đọc lại. Dài hơn hai lần AI quá giờ. */
const LEASE_MS = 90_000;
const RETRY_MS = 2 * 60_000;
const IMAGE_TTL_MS = 30 * 86_400_000;
const DAY_MS = 86_400_000;
/** Mỗi lượt cron đọc ít tờ thôi: giới hạn 50 lệnh gọi một lượt. */
const PER_CRON = 3;

type Unsure = 'date' | 'category';
export interface SlipEntry {
  amount: number | null;
  description: string | null;
  /** YYYY-MM-DD */
  date: string;
  category: CategoryKey;
  source: DeferredSource | null;
  /** Ô có điền sẵn nhưng AI không chắc; người dùng đụng vào thì hết. */
  unsure: Unsure[];
}

interface Row {
  id: string; created_at: number; entry: string | null; error: string | null;
  tries: number; next_at: number; blank: number; thumb?: string | null;
}

export type SlipFailure = { error: string; status: number } | { choices: [number, number]; status: 422 };
const GONE: SlipFailure = { error: 'Tờ này không còn chờ nữa.', status: 404 };
const INVALID: SlipFailure = { error: 'Yêu cầu không hợp lệ.', status: 400 };

const dayOf = (ms: number): string => {
  const { y, m, d } = vnToday(ms);
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
};
const blankEntry = (createdAt: number): SlipEntry =>
  ({ amount: null, description: null, date: dayOf(createdAt), category: 'other', source: null, unsure: ['category'] });

const COLUMNS = 'id, created_at, entry, error, tries, next_at, image IS NULL AS blank';

/** `reading` = cứ chờ; `stuck` = chưa đọc được, người dùng nhập tay hoặc bấm đọc lại. */
function publicSlip(r: Row) {
  const givenUp = r.blank === 1 || (r.tries >= MAX_TRIES && r.next_at <= Date.now());
  return {
    id: r.id,
    state: r.entry ? 'ready' : r.error || givenUp ? 'stuck' : 'reading',
    entry: r.entry ? JSON.parse(r.entry) as SlipEntry : blankEntry(r.created_at),
    ...(r.entry ? {} : { error: r.error ?? (givenUp ? 'AI chưa đọc được ảnh này.' : null) }),
    image: r.blank === 0,
    ...(r.thumb === undefined ? {} : { thumb: r.thumb }),
  };
}

/** Các tờ đang chờ, mới nhất trước. `brief` = không kèm ảnh nhỏ. */
export async function listSlips(db: D1Database, chatId: number, brief: boolean) {
  const { results } = await db.prepare(
    `SELECT ${COLUMNS}${brief ? '' : ', thumb'} FROM web_slip WHERE chat_id = ? ORDER BY created_at DESC, id`,
  ).bind(chatId).all<Row>();
  return results.map(publicSlip);
}

export async function slipImage(db: D1Database, chatId: number, id: string | null): Promise<string | null> {
  if (!id || !ENTRY_ID.test(id)) return null;
  const r = await db.prepare('SELECT image FROM web_slip WHERE id = ? AND chat_id = ?')
    .bind(id, chatId).first<{ image: string | null }>();
  return r?.image ?? null;
}

/** Nhận một ảnh. Gửi lại cùng id (rớt mạng lúc chờ trả lời) thì vẫn một tờ. */
export async function addSlip(
  db: D1Database, chatId: number, body: Record<string, unknown> | null,
): Promise<{ id: string } | SlipFailure> {
  const { id, image, thumb } = body ?? {};
  if (typeof id !== 'string' || !ENTRY_ID.test(id)) return INVALID;
  if (typeof image !== 'string' || !JPEG.test(image) || typeof thumb !== 'string' || thumb.length > MAX_THUMB || !JPEG.test(thumb)) {
    return { error: 'Ảnh không hợp lệ hoặc quá lớn.', status: 400 };
  }
  const { meta } = await db.prepare(
    `INSERT INTO web_slip (id, chat_id, created_at, image, thumb)
     SELECT ?1, ?2, ?3, ?4, ?5 WHERE (SELECT COUNT(*) FROM web_slip) < ?6
     ON CONFLICT(id) DO NOTHING`,
  ).bind(id, chatId, Date.now(), image, thumb, MAX_WAITING).run();
  if (!meta.changes && !await db.prepare('SELECT 1 FROM web_slip WHERE id = ? AND chat_id = ?').bind(id, chatId).first()) {
    return { error: `Đang có ${MAX_WAITING} tờ chờ xem. Bạn xem bớt rồi gửi tiếp giúp.`, status: 422 };
  }
  return { id };
}

/**
 * Cho AI đọc một tờ: tờ `id`, hoặc tờ cũ nhất tới lượt. `false` = không có tờ nào để đọc.
 * Giữ chỗ và đọc ảnh trong MỘT câu lệnh, nên cron và trang không cùng đọc một tờ.
 */
export async function readSlip(env: Env, id: string | null = null): Promise<boolean> {
  const now = Date.now();
  const slip = await env.DB.prepare(
    `UPDATE web_slip SET tries = tries + 1, next_at = ?1, error = NULL WHERE id = (
       SELECT id FROM web_slip WHERE entry IS NULL AND image IS NOT NULL AND tries < ?2 AND next_at <= ?3
         AND (?4 IS NULL OR id = ?4) ORDER BY created_at LIMIT 1)
     RETURNING id, image, created_at, tries`,
  ).bind(now + LEASE_MS, MAX_TRIES, now, id).first<{ id: string; image: string; created_at: number; tries: number }>();
  if (!slip) return false;

  const r = await readPhoto(env, slip.image);
  if ('error' in r) {
    // Hết lượt trong ngày không tính là một lần thử: chờ tới lúc Cloudflare tính lại lượt (0 giờ UTC).
    const spent = r.status === 429;
    await env.DB.prepare('UPDATE web_slip SET error = ?, tries = ?, next_at = ? WHERE id = ? AND entry IS NULL').bind(
      r.error, spent ? slip.tries - 1 : slip.tries,
      spent ? (Math.floor(now / DAY_MS) + 1) * DAY_MS + RETRY_MS : slip.tries < MAX_TRIES ? Date.now() + slip.tries * RETRY_MS : 0,
      slip.id,
    ).run();
    return true;
  }
  const blank = blankEntry(slip.created_at);
  const entry: SlipEntry = {
    amount: r.amount, description: r.description, source: r.source,
    date: r.date ?? blank.date, category: r.category ?? blank.category,
    // AI được dặn: không có manh mối nào thì chọn "Linh tinh".
    unsure: [...(r.date ? [] : ['date' as const]), ...(r.category && r.category !== 'other' ? [] : ['category' as const])],
  };
  // Người dùng đã tự nhập trong lúc chờ thì giữ của người dùng.
  await env.DB.prepare('UPDATE web_slip SET entry = ?, error = NULL WHERE id = ? AND entry IS NULL')
    .bind(JSON.stringify(entry), slip.id).run();
  return true;
}

/** Cron: đọc nốt các tờ mà lượt đọc ngay sau khi gửi bị cắt hoặc hỏng, và bỏ ảnh quá cũ. */
export async function readDueSlips(env: Env): Promise<boolean> {
  await ensureWebTables(env.DB);
  await env.DB.prepare('UPDATE web_slip SET image = NULL, thumb = NULL WHERE created_at < ? AND image IS NOT NULL')
    .bind(Date.now() - IMAGE_TTL_MS).run();
  let n = 0;
  while (n < PER_CRON && await readSlip(env)) n++;
  return n > 0;
}

/** Người dùng bấm "Đọc lại". */
export async function retrySlip(env: Env, chatId: number, id: unknown): Promise<boolean> {
  if (typeof id !== 'string' || !ENTRY_ID.test(id)) return false;
  const { meta } = await env.DB.prepare(
    `UPDATE web_slip SET tries = 0, next_at = 0, error = NULL
      WHERE id = ? AND chat_id = ? AND entry IS NULL AND image IS NOT NULL AND (error IS NOT NULL OR next_at <= ?)`,
  ).bind(id, chatId, Date.now()).run();
  return meta.changes > 0;
}

async function loadEntry(db: D1Database, chatId: number, id: unknown): Promise<SlipEntry | null> {
  if (typeof id !== 'string' || !ENTRY_ID.test(id)) return null;
  const r = await db.prepare('SELECT created_at, entry FROM web_slip WHERE id = ? AND chat_id = ?')
    .bind(id, chatId).first<{ created_at: number; entry: string | null }>();
  return r && (r.entry ? JSON.parse(r.entry) as SlipEntry : blankEntry(r.created_at));
}

/** Sửa vài ô của một tờ, chưa ghi khoản. Cùng luật với ô nhập tay. */
export async function editSlip(
  env: Env, chatId: number, body: Record<string, unknown> | null,
): Promise<{ entry: SlipEntry } | SlipFailure> {
  const old = await loadEntry(env.DB, chatId, body?.id);
  if (!body || !old) return GONE;
  const has = (k: string) => Object.hasOwn(body, k);
  const next: Record<string, unknown> = { ...old };
  for (const k of ['amount', 'description', 'date', 'category', 'source']) if (has(k)) next[k] = body[k];
  if (has('category') && !DEFERRED_ALLOWED.has(next.category as CategoryKey) && !has('source')) next.source = null;
  // Ô còn trống thì thay tạm bằng giá trị hợp lệ, để các ô kia vẫn được kiểm.
  const r = readEntry(env, {
    ...next, id: body.id, amount: next.amount ?? 1, description: next.description ?? 'x',
  }, { shortcodes: {} });
  if (!r.ok) return 'choices' in r ? { choices: r.choices, status: 422 } : { error: r.error, status: 422 };
  const entry: SlipEntry = {
    amount: next.amount === null ? null : r.entry.amount,
    description: next.description === null ? null : r.entry.description,
    date: next.date as string, category: r.entry.category, source: r.entry.source,
    unsure: old.unsure.filter((k) => !has(k)),
  };
  const { meta } = await env.DB.prepare('UPDATE web_slip SET entry = ?, error = NULL WHERE id = ? AND chat_id = ?')
    .bind(JSON.stringify(entry), body.id, chatId).run();
  return meta.changes ? { entry } : GONE;
}

export async function dropSlip(db: D1Database, chatId: number, id: unknown): Promise<boolean> {
  if (typeof id !== 'string' || !ENTRY_ID.test(id)) return false;
  await db.prepare('DELETE FROM web_slip WHERE id = ? AND chat_id = ?').bind(id, chatId).run();
  return true;
}

/**
 * Xác nhận: tờ thành khoản như khoản nhập tay, rồi mất cả tờ lẫn ảnh. Mã của tờ cũng là mã của khoản,
 * nên bấm hai lần, hay bấm trên hai máy, vẫn chỉ ra một khoản.
 */
export async function confirmSlip(
  env: Env, chatId: number, body: Record<string, unknown> | null,
): Promise<{ tell: (() => Promise<void>) | null } | SlipFailure> {
  const entry = await loadEntry(env.DB, chatId, body?.id);
  if (!body || !entry) return GONE;
  if (entry.amount === null) return { error: 'Tờ này chưa có số tiền.', status: 422 };
  const input = readEntry(env, { ...entry, id: body.id }, noteAtHand());
  if (!input.ok) return { error: 'error' in input ? input.error : 'Số tiền chưa đúng.', status: 422 };
  const r = await acceptEntry(env, chatId, input.entry, input.id);
  if (r.status === 'lost') return { error: 'Chưa ghi được tờ này. Bạn thử lại giúp.', status: 503 };
  await dropSlip(env.DB, chatId, input.id);
  return { tell: r.status === 'saved' ? r.tell : null };
}
