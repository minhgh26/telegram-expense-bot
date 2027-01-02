import { isCategory, isDeferredSource } from './config';
import type { ExactEntry } from './handlers/write';
import { ensureLedger, type ExcelEventDetail, type PlacedRow } from './ledger';
import { fromExcelSerial } from './parse/date';
import { decodeStoredEntry } from './parse/message';
import { type EntryAction, ensureQueueTables } from './queue';
import { FORMULA } from './web/entry';

/**
 * Lịch sử của từng khoản, đọc từ nhật ký thao tác (`entry_event`) để hiện trên trang web và để quay lại bản
 * trước. Chỗ sửa tay trong Excel chỉ có ở đây sau khi bot nhận ra (docs/adr/0006), nên lúc quay lại bản trước vẫn
 * phải tìm đúng dòng trong Excel rồi mới sửa (`revertEntry`). Khoản nhận trước khi có nhật ký thì không có ở đây.
 */

/** Nội dung của khoản sau một lần ghi hay sửa. */
export type Version = Pick<ExactEntry, 'amount' | 'category' | 'description' | 'date' | 'source'>;

export const versionOf = ({ amount, category, description, date, source }: ExactEntry): Version =>
  ({ amount, category, description, date, source });

export const sameVersion = (a: Version, b: Version): boolean =>
  a.amount === b.amount && a.category === b.category && a.description === b.description && a.source === b.source
  && a.date.y === b.date.y && a.date.m === b.date.m && a.date.d === b.date.d;

/**
 * Dòng Excel → khoản, ngược với `buildRow`. `null` nếu bot không tự ghi ra được dòng như vậy: nhóm lạ,
 * thiếu ngày, hoặc ngày thuộc tháng khác với sheet đang chứa nó.
 */
function versionOfRow(row: PlacedRow): Version | null {
  if (!isCategory(row.category) || row.serial === null || !Number.isInteger(row.serial)) return null;
  const date = fromExcelSerial(row.serial);
  if (date.y !== row.year || date.m !== row.month) return null;
  const m = /^\[(\w+)\] (.*)$/s.exec(row.description);
  const source = m && isDeferredSource(m[1]!) ? m[1] : null;
  return { amount: row.amount, category: row.category, description: source ? m![2]! : row.description, date, source };
}

/** Nội dung hiện tại của khoản theo bản chép Excel, đã gồm chỗ sửa tay. `null` = không có, hoặc bot không ghi ra được. */
export async function versionInExcel(db: D1Database, id: string): Promise<Version | null> {
  await ensureLedger(db);
  const row = await db.prepare(
    'SELECT category, description, serial, amount, year, month FROM expense WHERE entry_id = ?',
  ).bind(id).first<PlacedRow>();
  return row && versionOfRow(row);
}

export interface Step {
  /** Id dòng nhật ký, cũng là tên của bản mà bước này tạo ra. */
  id: number;
  at: number;
  action: Exclude<EntryAction, 'writing' | 'excel_reported'>;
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
  /** `lost` = bot đã thôi thử ghi; `removed` = dòng bị xoá tay trong Excel. */
  status: 'waiting' | 'excel' | 'undone' | 'removed' | 'lost';
  now: Version;
  /** Mới nhất đứng trước. */
  steps: Step[];
}

export interface EventRow { id: number; chat_id: number; action: EntryAction; detail: string | null; created_at: number }

/** Một khoản và mọi bước của nó. `events` theo thứ tự thời gian; `null` nếu thiếu dòng "nhận". */
function replay(events: EventRow[]): { history: Omit<EntryHistory, 'id'>; entry: ExactEntry } | null {
  let entry: ExactEntry | null = null;
  let status: EntryHistory['status'] = 'waiting';
  const steps: Step[] = [];
  /** Đang có dòng Excel mà bot không tự ghi ra được: không quay lại được cho tới khi nó bình thường trở lại. */
  let odd = false;
  const unusable = new Set<Step>();
  for (const e of events) {
    const detail = e.detail === null ? {} : JSON.parse(e.detail);
    if (e.action === 'received' || e.action === 'restored') {
      const { entryId: _id, said: _said, webId: _web, fixed: _fixed, ...received } =
        decodeStoredEntry<ExactEntry & { entryId?: string; said?: string; webId?: string; fixed?: true }>(e.detail!);
      entry = received;
    }
    if (!entry) return null;
    const before: Version = versionOf(entry);
    const step: Step = { id: e.id, at: e.created_at, action: e.action as Step['action'] };
    switch (e.action) {
      case 'received': case 'restored':
        status = 'waiting';
        odd = false;
        step.after = before;
        break;
      case 'writing': case 'written':
        // Mã viết tắt có thể tới lúc ghi mới bung ra: lấy mô tả đúng như trong Excel.
        if (Array.isArray(detail.values)) {
          const prefix: string = entry.source ? `[${entry.source}] ` : '';
          const typed = entry.description;
          const description = String(detail.values[0]).slice(prefix.length);
          entry = { ...entry, description };
          // Bung mã không phải là một lần sửa: các bước trước đó cũng mang mô tả đã bung.
          for (const s of steps) {
            for (const k of ['before', 'after'] as const) {
              if (s[k]?.description === typed) s[k] = { ...s[k], description };
            }
          }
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
      case 'excel_added': case 'excel_edited': {
        const { to, byBot } = detail as ExcelEventDetail;
        // Bảng khoản từng thiếu dòng này, không phải người dùng thêm.
        if (byBot && status === 'excel') continue;
        status = 'excel';
        const next = versionOfRow(to!);
        odd = !next;
        entry = next ? { ...entry, ...next } : { ...entry, amount: to!.amount };
        break;
      }
      case 'excel_removed': status = 'removed'; break;
      // Loại thao tác của bản bot mới hơn: bỏ qua, đừng làm hỏng cả danh sách.
      default: continue;
    }
    if (['amount', 'category', 'reverted', 'excel_added', 'excel_edited'].includes(e.action)) {
      const after = versionOf(entry);
      Object.assign(step, { before, after });
      if (odd || FORMULA.test(after.description)) unusable.add(step);
    }
    steps.push(step);
  }
  if (!entry) return null;

  const now = versionOf(entry);
  steps.reverse();
  // Mỗi bản chỉ có một chỗ để bấm: lần gần nhất khoản mang nội dung đó. Khoản đã hoàn tác thì lấy lại được cả bản cuối.
  const gone = status === 'undone' || status === 'removed';
  const offered: Version[] = gone ? [] : [now];
  for (const s of steps) {
    if (status === 'lost' || (odd && !gone) || !s.after || unusable.has(s)
      || offered.some((v) => sameVersion(v, s.after!))) continue;
    s.back = true;
    offered.push(s.after);
  }
  return { history: { chatId: events[0]!.chat_id, status, now, steps }, entry };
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
  const found = await historiesOf(db, page.map((h) => h.entry_id));
  return {
    entries: page.flatMap(({ entry_id: id }) => found.get(id) ?? []),
    next: heads.length > PAGE ? page.at(-1)!.id : null,
  };
}

export async function historiesOf(db: D1Database, ids: string[]): Promise<Map<string, EntryHistory>> {
  await ensureQueueTables(db);
  const found = new Map<string, EntryHistory>();
  if (!ids.length) return found;
  const { results } = await db.prepare(
    `SELECT entry_id, ${COLUMNS} FROM entry_event WHERE entry_id IN (${ids.map(() => '?').join()}) ORDER BY id`,
  ).bind(...ids).all<EventRow & { entry_id: string }>();
  const byEntry = new Map<string, EventRow[]>(ids.map((id) => [id, []]));
  for (const r of results) byEntry.get(r.entry_id)!.push(r);
  for (const [id, events] of byEntry) {
    const r = replay(events);
    if (r) found.set(id, { id, ...r.history });
  }
  return found;
}

/** Một tin đã gõ ở ô chat của trang web, kèm khoản của nó như HIỆN GIỜ: sửa hay hoàn tác ở đâu cũng thấy theo. */
export interface Said {
  /** Mã trang web đặt cho tin lúc gửi. */
  id: string;
  at: number; text: string; now: Version; status: EntryHistory['status'];
}
const SAID_PAGE = 20;

/** Các tin gần nhất của một tài khoản, cũ trước. `before` = mốc `next` của trang trước. */
export async function listSaid(
  db: D1Database, chatId: number, before: number | null,
): Promise<{ said: Said[]; next: number | null }> {
  await ensureQueueTables(db);
  const { results } = await db.prepare(
    `SELECT id, entry_id, created_at, json_extract(detail, '$.said') AS text, json_extract(detail, '$.webId') AS web_id
       FROM entry_event
      WHERE action = 'received' AND chat_id = ? AND id < ? AND json_extract(detail, '$.said') IS NOT NULL
      ORDER BY id DESC LIMIT ?`,
  ).bind(chatId, before ?? Number.MAX_SAFE_INTEGER, SAID_PAGE + 1)
    .all<{ id: number; entry_id: string; created_at: number; text: string; web_id: string }>();
  const page = results.slice(0, SAID_PAGE);
  const found = await historiesOf(db, page.map((r) => r.entry_id));
  return {
    said: page.flatMap((r) => {
      const h = found.get(r.entry_id);
      return h ? [{ id: r.web_id, at: r.created_at, text: r.text, now: h.now, status: h.status }] : [];
    }).reverse(),
    next: results.length > SAID_PAGE ? page.at(-1)!.id : null,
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
  /** Có khi khoản không còn trong Excel: khoản để ghi lại, và bước đã bỏ nó đi. */
  gone: {
    entry: ExactEntry; step: number;
    /** Có khi dòng bị xoá tay: nội dung của nó lúc bị xoá. */
    byHand: ExactEntry | null;
  } | null;
} | null> {
  const r = replay(await eventsOf(db, id));
  const to = r?.history.steps.find((s) => s.id === step && s.back)?.after;
  if (!r || !to) return null;
  const drop = r.history.steps.find((s) => s.action === 'undone' || s.action === 'excel_removed');
  return {
    chatId: r.history.chatId, to,
    gone: r.history.status === 'undone' || r.history.status === 'removed'
      ? {
        entry: { ...r.entry, ...to }, step: drop!.id, byHand: r.history.status === 'removed' ? r.entry : null,
      } : null,
  };
}
