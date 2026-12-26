import type { CategoryKey, DeferredSource } from './config';
import type { ExactEntry } from './handlers/write';
import type { VNDate } from './parse/date';
import { decodeStoredEntry } from './parse/message';
import { type EntryAction, ensureQueueTables } from './queue';

/**
 * Lịch sử của từng khoản, đọc từ nhật ký thao tác (`entry_event`) để hiện trên trang web và để quay lại bản
 * trước. Nhật ký không biết việc sửa tay trong Excel, nên lúc quay lại bản trước vẫn phải tìm đúng dòng
 * trong Excel rồi mới sửa (`revertEntry`). Khoản nhận trước khi có nhật ký thì không có ở đây.
 */

/** Phần của khoản mà bot sửa được. */
export interface Version { amount: number; category: CategoryKey }

export interface Step {
  /** Id dòng nhật ký, cũng là tên của bản mà bước này tạo ra. */
  id: number;
  at: number;
  action: Exclude<EntryAction, 'writing'>;
  /** Có khi bước này làm khoản đổi nội dung. */
  before?: Version;
  after?: Version;
  /** Số lần lỗi liền nhau, gộp thành một bước. */
  times?: number;
  /** Quay lại được bản của bước này. */
  back?: true;
}

export interface EntryHistory {
  id: string;
  chatId: number;
  /** `lost` = bot đã thôi thử ghi. */
  status: 'waiting' | 'excel' | 'undone' | 'lost';
  description: string; date: VNDate; source: DeferredSource | null;
  now: Version;
  /** Mới nhất đứng trước. */
  steps: Step[];
}

export interface EventRow { id: number; chat_id: number; action: EntryAction; detail: string | null; created_at: number }

const same = (a: Version, b: Version) => a.amount === b.amount && a.category === b.category;

/** Một khoản và mọi bước của nó. `events` theo thứ tự thời gian; `null` nếu thiếu dòng "nhận". */
function replay(events: EventRow[]): { history: Omit<EntryHistory, 'id'>; entry: ExactEntry } | null {
  let entry: ExactEntry | null = null;
  let status: EntryHistory['status'] = 'waiting';
  const steps: Step[] = [];
  for (const e of events) {
    const detail = e.detail === null ? {} : JSON.parse(e.detail);
    if (e.action === 'received' || e.action === 'restored') {
      const { entryId: _id, ...received } = decodeStoredEntry<ExactEntry & { entryId?: string }>(e.detail!);
      entry = received;
    }
    if (!entry) return null;
    const before: Version = { amount: entry.amount, category: entry.category };
    const step: Step = { id: e.id, at: e.created_at, action: e.action as Step['action'] };
    switch (e.action) {
      case 'received': case 'restored':
        status = 'waiting';
        step.after = before;
        break;
      case 'writing': case 'written':
        // Mã viết tắt có thể tới lúc ghi mới bung ra: lấy mô tả đúng như trong Excel.
        if (Array.isArray(detail.values)) {
          const prefix: string = entry.source ? `[${entry.source}] ` : '';
          entry = { ...entry, description: String(detail.values[0]).slice(prefix.length) };
          delete entry.unexpanded;
        }
        if (e.action === 'writing') continue;
        status = 'excel';
        break;
      case 'failed': case 'gave_up': {
        if (e.action === 'gave_up') status = 'lost';
        const last = steps.at(-1);
        if (e.action === 'failed' && last?.action === 'failed') {
          Object.assign(last, { at: step.at, times: last.times! + 1 });
          continue;
        }
        if (e.action === 'failed') step.times = 1;
        break;
      }
      case 'amount': entry = { ...entry, amount: detail.to }; break;
      case 'category': entry = { ...entry, category: detail.to }; break;
      case 'reverted': entry = { ...entry, ...detail.to as Version }; break;
      case 'undone': status = 'undone'; break;
      case 'edit_failed': break;
      // Loại thao tác của bản bot mới hơn: bỏ qua, đừng làm hỏng cả danh sách.
      default: continue;
    }
    if (e.action === 'amount' || e.action === 'category' || e.action === 'reverted') {
      Object.assign(step, { before, after: { amount: entry.amount, category: entry.category } });
    }
    steps.push(step);
  }
  if (!entry) return null;

  const now: Version = { amount: entry.amount, category: entry.category };
  steps.reverse();
  // Mỗi bản chỉ có một chỗ để bấm: lần gần nhất khoản mang nội dung đó. Khoản đã hoàn tác thì lấy lại được cả bản cuối.
  const offered: Version[] = status === 'undone' ? [] : [now];
  for (const s of steps) {
    if (status === 'lost' || !s.after || offered.some((v) => same(v, s.after!))) continue;
    s.back = true;
    offered.push(s.after);
  }
  const { description, date, source } = entry;
  return { history: { chatId: events[0]!.chat_id, status, description, date, source, now, steps }, entry };
}

const COLUMNS = 'id, chat_id, action, detail, created_at';
const PAGE = 8;

/** Các khoản nhận gần nhất. `before` = mốc `next` của trang trước. */
export async function listHistory(
  db: D1Database, before: number | null,
): Promise<{ entries: EntryHistory[]; next: number | null }> {
  await ensureQueueTables(db);
  const { results: heads } = await db.prepare(
    `SELECT id, entry_id FROM entry_event
      WHERE action = 'received' AND entry_id IS NOT NULL AND id < ? ORDER BY id DESC LIMIT ?`,
  ).bind(before ?? Number.MAX_SAFE_INTEGER, PAGE + 1).all<{ id: number; entry_id: string }>();
  const page = heads.slice(0, PAGE);
  if (!page.length) return { entries: [], next: null };
  const { results } = await db.prepare(
    `SELECT entry_id, ${COLUMNS} FROM entry_event WHERE entry_id IN (${page.map(() => '?').join()}) ORDER BY id`,
  ).bind(...page.map((h) => h.entry_id)).all<EventRow & { entry_id: string }>();
  const byEntry = new Map<string, EventRow[]>(page.map((h) => [h.entry_id, []]));
  for (const r of results) byEntry.get(r.entry_id)!.push(r);
  return {
    entries: page.flatMap(({ entry_id: id }) => {
      const r = replay(byEntry.get(id)!);
      return r ? [{ id, ...r.history }] : [];
    }),
    next: heads.length > PAGE ? page.at(-1)!.id : null,
  };
}

async function eventsOf(db: D1Database, id: string): Promise<EventRow[]> {
  await ensureQueueTables(db);
  const { results } = await db.prepare(`SELECT ${COLUMNS} FROM entry_event WHERE entry_id = ? ORDER BY id`)
    .bind(id).all<EventRow>();
  return results;
}

export async function entryHistory(db: D1Database, id: string): Promise<EntryHistory | null> {
  const r = replay(await eventsOf(db, id));
  return r && { id, ...r.history };
}

/** Bản mà bước `step` tạo ra, nếu còn quay lại được. Mọi con số lấy từ nhật ký, không lấy từ trình duyệt. */
export async function versionAt(db: D1Database, id: string, step: number): Promise<{
  chatId: number; to: Version;
  /** Có khi khoản đã hoàn tác: khoản để ghi lại, và bước hoàn tác bị đảo ngược. */
  undone: { entry: ExactEntry; step: number } | null;
} | null> {
  const r = replay(await eventsOf(db, id));
  const to = r?.history.steps.find((s) => s.id === step && s.back)?.after;
  if (!r || !to) return null;
  return {
    chatId: r.history.chatId, to,
    undone: r.history.status === 'undone'
      ? { entry: { ...r.entry, ...to }, step: r.history.steps.find((s) => s.action === 'undone')!.id } : null,
  };
}
