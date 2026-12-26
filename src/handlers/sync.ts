import { sheetName } from '../config';
import { type Env, allowedChatIds } from '../env';
import { AuthExpiredError } from '../graph/auth';
import { GraphError } from '../graph/client';
import { withExcel } from '../graph/excel';
import { readContentTag, readSheetOnly } from '../graph/workbook';
import { hasWorkbook } from '../graph/workbook-year';
import {
  type BookState, type ExcelEventDetail, acceptSheet, noteContentTag, noteMissingSheet, outdatedMonths,
} from '../ledger';
import { vnToday } from '../parse/date';
import { eventStatement, listQueued } from '../queue';
import { sendMessage } from '../telegram/api';
import { type NetChange, excelChangesText } from '../telegram/excel-changes';

/** Gói miễn phí giới hạn số câu lệnh D1 và lệnh gọi ra ngoài mỗi lượt; lượt sau đọc tiếp. */
const SHEETS_PER_RUN = 2;

/** Người nhận tin báo, cũng là tài khoản ghi trong nhật ký cho chỗ sửa tay. */
const ownerOf = (env: Env): number => Number(allowedChatIds(env)[0]);

/** Đọc một sheet vào bản chép. `false` = Excel đang bận, lượt sau làm. */
async function syncMonth(env: Env, year: number, month: number, state: BookState): Promise<boolean> {
  // Giữ khoá: bot thêm dòng giữa lúc đọc thì dòng đó trông như người dùng thêm.
  return await withExcel(env, 0, async (excel) => {
    // Khoản ghi dở: dòng có thể đã ở trong Excel mà D1 chưa biết. Chờ nó xong.
    const busy = (await listQueued(env.DB)).some(({ entry: e }) =>
      e.before !== undefined && !e.written && e.date.y === year && e.date.m === month);
    if (busy) return true;
    try {
      const sheet = await readSheetOnly(excel, year, sheetName(month));
      await acceptSheet(env.DB, ownerOf(env), year, month, sheet, state);
    } catch (err) {
      if (!(err instanceof GraphError && err.status === 404)) throw err;
      await noteMissingSheet(env.DB, year, month, state);
    }
    return true;
  }) !== null;
}

/**
 * Giữ bản chép trong D1 theo kịp Excel. Chạy mỗi phút: hỏi file có đổi không (một lệnh gọi nhẹ), có đổi
 * thì đọc lại vài sheet. Tháng này và tháng trước đọc ngay; các tháng khác chờ file đứng yên.
 */
export async function syncBooks(env: Env): Promise<void> {
  if (!ownerOf(env)) return;
  const today = vnToday(Date.now());
  const previous = today.m === 1 ? { y: today.y - 1, m: 12 } : { y: today.y, m: today.m - 1 };
  const recent = (y: number, m: number) =>
    (y === today.y && m === today.m) || (y === previous.y && m === previous.m);

  let budget = SHEETS_PER_RUN;
  for (const year of [today.y, today.y - 1, today.y + 1].filter((y) => hasWorkbook(env, y))) {
    try {
      const state = await noteContentTag(env.DB, year, await readContentTag(env, year));
      if (!budget) continue;
      const months = (await outdatedMonths(env.DB, year, state.ctag))
        .filter((m) => state.settled || recent(year, m))
        // Tháng này, tháng trước, rồi lùi dần; tháng chưa tới sau cùng.
        .sort((a, b) => age(year, a, today) - age(year, b, today));
      for (const month of months) {
        if (!budget) break;
        budget -= 1;
        try {
          if (!await syncMonth(env, year, month, state)) return;
        } catch (err) {
          if (err instanceof AuthExpiredError) throw err;
          console.error(`chua chep duoc thang ${month}/${year}:`, err);
        }
      }
    } catch (err) {
      console.error(`chua so duoc file ${year}:`, err);
      if (err instanceof AuthExpiredError) return;
    }
  }
}

const age = (y: number, m: number, today: { y: number; m: number }): number => {
  const months = (today.y - y) * 12 + today.m - m;
  return months >= 0 ? months : 100 - months;
};

/** Chờ người dùng sửa xong hẳn rồi báo một lần; sửa liên tục thì cũng không chờ quá một giờ. */
const QUIET_MS = 10 * 60_000;
const MAX_WAIT_MS = 60 * 60_000;

/** Báo các dòng Excel bị sửa tay, gộp nhiều lần sửa một dòng thành một. Sửa rồi trả lại như cũ thì không báo. */
export async function reportExcelChanges(env: Env): Promise<void> {
  const { results } = await env.DB.prepare(
    `SELECT id, entry_id, detail, created_at FROM entry_event
      WHERE id > COALESCE((SELECT MAX(id) FROM entry_event WHERE action = 'excel_reported'), 0)
        AND action IN ('excel_added', 'excel_edited', 'excel_removed') ORDER BY id`,
  ).all<{ id: number; entry_id: string; detail: string; created_at: number }>();
  if (!results.length) return;
  const now = Date.now();
  if (now - results.at(-1)!.created_at < QUIET_MS && now - results[0]!.created_at < MAX_WAIT_MS) return;

  const net = new Map<string, NetChange>();
  for (const r of results) {
    const { from, to, byBot } = JSON.parse(r.detail) as ExcelEventDetail;
    const seen = net.get(r.entry_id);
    net.set(r.entry_id, { from: seen ? seen.from : from ?? (byBot ? to : undefined), to });
  }
  const changes = [...net.values()].filter(({ from, to }) => JSON.stringify(from) !== JSON.stringify(to));
  if (changes.length) await sendMessage(env, ownerOf(env), excelChangesText(changes));
  await eventStatement(env.DB, {
    entryId: null, chatId: ownerOf(env), action: 'excel_reported', detail: { rows: changes.length },
  }).run();
}
