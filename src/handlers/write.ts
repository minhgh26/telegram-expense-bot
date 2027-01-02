import { CATEGORIES, type CategoryKey, sheetName, tableName } from '../config';
import {
  claimEntry, clearLastWrite, type EntryRecord, getEntry, newEntryId, putEntry, stopAwaitingAmount,
} from '../db';
import type { Env } from '../env';
import { AuthExpiredError } from '../graph/auth';
import { findRowIndex } from '../graph/find-row';
import type { RowValues } from '../graph/sheet';
import { computeTotals, type Totals } from '../graph/totals';
import { appendRow, fixDateFormat, readSheet, readTableRows } from '../graph/workbook';
import { changeStatements } from '../ledger';
import { loadNote } from '../note';
import { toExcelSerial, vnToday } from '../parse/date';
import { expandShortcodes, type ParsedEntry } from '../parse/message';
import {
  MAX_ATTEMPTS, type Queued, type ReceivedExtra, changeQueued, dropQueued, enqueue, failQueued, listQueued, markWritten,
} from '../queue';
import { editButtons, editMessage, sendMessage } from '../telegram/api';
import { confirmation, entryLine, esc } from '../telegram/format';
import { entryKeyboard } from './entry-buttons';
import { FORMULA } from '../web/entry';
import { countRows } from './pending';
import { tidyTable } from './tidy';

export type ExactEntry = Omit<ParsedEntry, 'amount'> & {
  amount: number;
};

/**
 * Bảng và sheet nhận khoản, trong file của năm `date.y`: luôn là tháng của khoản (`date.m`), bất kể nguồn —
 * xem docs/adr/0002-khoan-nam-o-thang-tieu-khong-phai-thang-tra.md. Khoản cũ
 * trong hàng đợi ghi lại có thể còn mang `targetMonth`; `decodeStoredEntry` đã bỏ nó.
 */
export function destinationOf(e: { category: CategoryKey; date: { m: number } }):
{ table: string; sheet: string } {
  return { table: tableName(e.category, e.date.m), sheet: sheetName(e.date.m) };
}

/**
 * Ba ô sẽ ghi vào Excel. Hàm thuần — không cần Env hay Graph để gọi.
 *
 * CHỖ DUY NHẤT ghép tiền tố nguồn (`[hsbc] `, `[vpb] `, `[spl] `, `[zlp] `) vào mô tả —
 * xem docs/adr/0001-tien-to-nguon-trong-cot-mo-ta.md.
 */
export function buildRow(e: ExactEntry): RowValues {
  const description = e.source ? `[${e.source}] ${e.description}` : e.description;
  return [description, toExcelSerial(e.date), e.amount];
}

/** Tin ✅ của một khoản: dùng cả lúc vừa ghi lẫn lúc sửa bằng nút. */
export function confirmationOf(e: ExactEntry, totals: Totals): string {
  const today = vnToday(Date.now());
  const isToday = today.y === e.date.y && today.m === e.date.m && today.d === e.date.d;
  return confirmation({ ...e, label: CATEGORIES[e.category].label }, totals, isToday, today.y);
}

/** Khoản trên một dòng, để tin nhắn nói rõ đang nhắc tới khoản nào. */
export const describeEntry = (e: ExactEntry): string =>
  entryLine({ ...e, label: CATEGORIES[e.category].label }, vnToday(Date.now()).y);

/** Tin báo ngay lúc nhận khoản. Ghi Excel xong thì chính tin này đổi thành tin ✅ có tổng. */
export const savedText = (e: ExactEntry): string =>
  `📝 Đã lưu: ${describeEntry(e)}\n⏳ Đang chuyển vào Excel, xong thì tổng hiện ở đây.`;

const heldText = (e: ExactEntry): string =>
  `⏳ OneDrive đang lỗi nên khoản này chưa vào Excel, bot vẫn giữ:\n${describeEntry(e)}\n\n`
  + 'Bot tự thử lại mỗi 5 phút, bạn không phải gõ lại.';

/** Bản ghi để các nút dưới tin biết khoản nằm ở đâu. */
export const recordOf = (id: string, chatId: number, messageId: number, e: ExactEntry): EntryRecord => ({
  id, chatId, messageId,
  tableName: destinationOf(e).table, valuesJson: JSON.stringify(buildRow(e)), entryJson: JSON.stringify(e),
});

/**
 * Mọi đường nhận khoản đi qua đây: lưu vào D1 rồi báo ngay, KHÔNG chờ OneDrive. Việc ghi vào
 * Excel là của `drainQueue`. `lost` = không lưu được, đã báo người dùng gõ lại.
 *
 * `tell` gửi tin 📝; tách ra để trang web trả lời trình duyệt trước.
 */
export async function acceptEntry(
  env: Env, chatId: number, e: ExactEntry, webId?: string,
  /** Mã của khoản đã hoàn tác đang được lấy lại, để lịch sử của nó nối tiếp. */
  restoredId?: string,
  extra?: ReceivedExtra,
  /** Việc khác phải lưu cùng lúc với khoản: cả hai cùng xong hoặc không gì cả. */
  also?: (entryId: string) => D1PreparedStatement,
): Promise<{ status: 'saved'; tell: () => Promise<void> } | { status: 'duplicate' } | { status: 'lost' }> {
  const entryId = restoredId ?? newEntryId();
  try {
    const kept = await enqueue(
      env.DB, chatId, { ...e, entryId }, webId, restoredId ? 'restored' : 'received', extra, also ? [also(entryId)] : [],
    );
    if (!kept) return { status: 'duplicate' };
  } catch (err) {
    console.error('khong luu duoc khoan:', err);
    await sendMessage(env, chatId, `❌ Chưa lưu được khoản này, bạn gõ lại giúp:\n${describeEntry(e)}`)
      .catch((sendErr) => console.error('khong bao duoc cho nguoi dung:', sendErr));
    return { status: 'lost' };
  }
  return {
    status: 'saved',
    // Khoản đã an toàn: không báo được thì chỉ log, `confirm` sẽ gửi tin mới.
    tell: async () => {
      try {
        const messageId = await sendMessage(env, chatId, savedText(e), entryKeyboard(entryId));
        if (messageId !== null) await putEntry(env.DB, recordOf(entryId, chatId, messageId, e));
        // Đã ghi khoản mới thì thôi chờ số tiền của lần bấm "Sửa tiền" trước đó.
        await stopAwaitingAmount(env.DB, chatId);
      } catch (err) {
        console.error('khong gui duoc tin da luu:', err);
      }
    },
  };
}

/** Khoản gõ trong Telegram: lưu, rồi trả lời ngay trong chat. */
export async function acceptMessage(env: Env, chatId: number, e: ExactEntry): Promise<void> {
  const r = await acceptEntry(env, chatId, e);
  if (r.status === 'saved') await r.tell();
}

/** Đổi chữ của tin về khoản này, giữ nút. Chưa có tin nào thì gửi tin mới. */
async function showEntry(env: Env, it: Queued, html: string): Promise<void> {
  const id = it.entry.entryId!;
  const old = await getEntry(env.DB, it.chatId, id);
  let messageId = old?.messageId ?? null;
  if (messageId === null) messageId = await sendMessage(env, it.chatId, html, entryKeyboard(id));
  else await editMessage(env, it.chatId, messageId, html, entryKeyboard(id));
  if (messageId !== null) await putEntry(env.DB, recordOf(id, it.chatId, messageId, it.entry));
}

/**
 * Chuyển một khoản đang chờ vào Excel. CHỈ gọi khi đang giữ khoá (`withExcel`).
 *
 * Lượt chạy có thể bị cắt ở bất kỳ dòng nào, và Graph có thể báo lỗi dù dòng đã được thêm. Vì vậy
 * trước khi thêm dòng, số dòng giống hệt được đếm và lưu lại (`before`); lần thử sau đếm lại, thấy
 * nhiều hơn thì không thêm nữa. Lỗi trước khi dòng vào Excel thì ném; sau đó chỉ log.
 */
async function moveToExcel(env: Env, it: Queued): Promise<void> {
  const { entry } = it;
  entry.entryId ??= newEntryId();
  if (entry.unexpanded) {
    const note = await loadNote(env);
    if (!note.unavailable) {
      const full = expandShortcodes(entry.description, note.shortcodes);
      // Trang web đã chặn công thức lúc nhận, nhưng khi đó mã chưa bung. Bung ra công thức thì giữ nguyên mã.
      if (!FORMULA.test(full)) entry.description = full;
      delete entry.unexpanded;
    }
  }
  const { y } = entry.date;
  const { table, sheet } = destinationOf(entry);
  // Bản ghi vào Excel và bản lưu để /undo đối chiếu PHẢI là cùng một mảng.
  const values = buildRow(entry);
  // Đọc TRƯỚC khi ghi: OneDrive có thể trả bản sheet cũ ngay sau lệnh ghi, nên tổng được tự cộng
  // khoản vừa ghi.
  const seen = await readSheet(env, y, sheet);
  const count = countRows(seen, values);
  const already = entry.written === true || (entry.before !== undefined && count > entry.before);
  let index: number | null = null;

  if (!already) {
    // Xoá bản ghi /undo của khoản trước TRƯỚC khi có dòng mới: nếu lưu bản ghi mới lỗi, /undo
    // báo không còn gì thay vì xoá nhầm khoản trước.
    await clearLastWrite(env.DB, it.chatId, it.createdAt);
    entry.before = count;
    // Từ đây mô tả không được đổi nữa, kẻo lần thử sau đếm nhầm sang dòng khác.
    delete entry.unexpanded;
    await changeQueued(env.DB, it, 'writing', { table, values, before: count });
    index = await appendRow(env, y, table, values);
  }

  // Từ đây dòng đã nằm trong Excel: lỗi chỉ được log, KHÔNG ném ra, kẻo khoản bị ghi lại.
  const quietly = async (việc: string, job: () => Promise<unknown>) => {
    try { await job(); } catch (err) { console.error(`khoản đã vào Excel, lỗi ${việc}:`, err); }
  };

  let marked = entry.written === true;
  if (!marked) {
    entry.written = true;
    await quietly('lưu trạng thái', async () => {
      const twins = (await listQueued(env.DB)).filter((o) => o.id !== it.id
        && o.entry.before !== undefined && !o.entry.written && o.entry.date.y === y
        && destinationOf(o.entry).sheet === sheet
        && JSON.stringify(buildRow(o.entry)) === JSON.stringify(values));
      // Bảng khoản lỗi thì vẫn phải đánh dấu đã ghi; lần so Excel sau tự bổ sung.
      const ledger = await changeStatements(env.DB, entry.entryId!, { to: { category: entry.category, values } })
        .catch((err) => { console.error('chua cap nhat duoc bang khoan:', err); return []; });
      await markWritten(env.DB, it, { sheet, table, index, values, twins }, ledger);
      marked = true;
    });
  }
  await quietly('đổi định dạng ngày', async () => {
    const at = index ?? findRowIndex(await readTableRows(env, y, table), values);
    if (at !== null) await fixDateFormat(env, y, table, at);
  });
  await quietly('gửi tin xác nhận', async () => {
    // Tổng theo ngày CỦA KHOẢN VỪA GHI, không phải hôm nay, để con số luôn chứa khoản vừa ghi.
    const { label, spend } = CATEGORIES[entry.category];
    const totals = computeTotals(seen, label, values[1], { amount: already ? 0 : entry.amount, spend });
    await showEntry(env, it, confirmationOf(entry, totals));
  });
  await tidyTable(env, it.chatId, y, table);
  await dropQueued(env.DB, it, marked ? undefined : 'written', marked ? undefined : { table, index, values });
}

/**
 * `moveToExcel` và cách xử lý khi hỏng: giữ khoản lại, báo người dùng một lần, thử đủ số lần thì
 * báo hẳn là không ghi được. `no-auth` = mọi khoản khác cũng sẽ hỏng y hệt.
 */
export async function processQueued(env: Env, it: Queued): Promise<'written' | 'failed' | 'no-auth'> {
  const { entry } = it;
  try {
    await moveToExcel(env, it);
    return 'written';
  } catch (err) {
    console.error('chua ghi duoc khoan:', err);
    const noAuth = err instanceof AuthExpiredError;
    const msg = err instanceof Error ? err.message : String(err);
    const firstTime = !entry.told;
    entry.told = true;
    await failQueued(env.DB, it, msg, !noAuth);
    if (!noAuth && it.attempts + 1 >= MAX_ATTEMPTS) {
      // Bot không thử nữa nên nút dưới tin cũng hết tác dụng.
      const r = entry.entryId ? await claimEntry(env.DB, it.chatId, entry.entryId) : null;
      if (r) await editButtons(env, it.chatId, r.messageId);
      await sendMessage(
        env, it.chatId,
        `❌ Bot đã thử ${MAX_ATTEMPTS} lần mà chưa ghi được khoản này và sẽ không thử nữa:\n`
        + `${describeEntry(entry)}\n\n`
        + `Bạn gõ lại hoặc ghi tay vào Excel giúp. Lỗi: <code>${esc(msg.slice(0, 200))}</code>`,
      );
    } else if (firstTime && noAuth) {
      await sendMessage(
        env, it.chatId,
        `🔑 Hết quyền OneDrive nên chưa ghi được, bot đã giữ khoản này lại:\n${describeEntry(entry)}\n\n`
        + 'Gửi /reauth để cấp quyền. Sau đó bot tự ghi trong khoảng 5 phút, bạn không phải gõ lại.',
      );
    } else if (firstTime) {
      await showEntry(env, it, heldText(entry));
    }
    return noAuth ? 'no-auth' : 'failed';
  }
}
