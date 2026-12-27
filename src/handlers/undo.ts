import type { CategoryKey } from '../config';
import {
  claimEntry, claimEntryByContent, entryIdByContent, restoreLastWrite, takeLastWrite,
} from '../db';
import type { Env } from '../env';
import { withExcel } from '../graph/excel';
import { findOwnRow } from '../graph/find-row';
import type { RowValues } from '../graph/sheet';
import { deleteRow, readTableRows } from '../graph/workbook';
import { countOthers, recordChange } from '../ledger';
import { serialYear } from '../parse/date';
import { dropQueued, eventStatement, newestQueued } from '../queue';
import { editButtons, editMessage, sendMessage } from '../telegram/api';
import { esc, formatVND } from '../telegram/format';
import { EDIT_WAIT_MS } from './edit';
import { failureText } from './failure';
import { describeEntry, processQueued } from './write';

export async function handleUndo(env: Env, chatId: number): Promise<void> {
  // Giữ khoá để không có khoản nào đang được ghi dở trong lúc quyết định bỏ khoản nào.
  const done = await withExcel(env, EDIT_WAIT_MS, async (excel) => { await undo(excel, chatId); return true; });
  if (!done) await sendMessage(env, chatId, '⏳ Bot đang ghi khoản khác vào Excel. Gửi lại /undo sau ít giây.');
}

async function undo(env: Env, chatId: number): Promise<void> {
  // Khoản gần nhất có thể chưa vào Excel. Không xét nó trước thì /undo xoá nhầm khoản cũ hơn
  // trong Excel, còn khoản người dùng muốn bỏ vẫn được ghi sau đó.
  const queued = await newestQueued(env.DB, chatId);
  if (queued && queued.entry.before === undefined) {
    const line = describeEntry(queued.entry);
    await dropQueued(env.DB, queued, 'undone', { where: 'queue' });
    await sendMessage(env, chatId, `↩️ Đã bỏ khoản đang chờ ghi: ${line}`);
    const r = queued.entry.entryId && await claimEntry(env.DB, chatId, queued.entry.entryId);
    if (r) await editMessage(env, chatId, r.messageId, `↩️ Đã hoàn tác: ${line}`);
    return;
  }
  // Lượt ghi trước đứt giữa chừng nên chưa rõ dòng đã vào Excel chưa: ghi cho xong rồi mới xoá.
  if (queued && await processQueued(env, queued) !== 'written') {
    await sendMessage(
      env, chatId,
      `⚠️ OneDrive đang lỗi nên chưa hoàn tác được: ${describeEntry(queued.entry)}. Gửi lại /undo sau ít phút.`,
    );
    return;
  }

  const last = await takeLastWrite(env.DB, chatId);
  if (!last) {
    await sendMessage(env, chatId, 'Không còn gì để hoàn tác.');
    return;
  }

  const expected = JSON.parse(last.valuesJson) as RowValues;
  const [description, serial, amount] = expected;
  // File chứa khoản suy từ ngày của chính khoản: ghi 31/12 rồi /undo sang năm mới vẫn đúng file.
  const year = serialYear(serial);
  const label = `${esc(description)} · ${formatVND(amount)}`;
  const keepForRetry = async (err: unknown) => {
    console.error('hoan tac that bai:', err);
    await restoreLastWrite(env.DB, chatId, last);
    await sendMessage(env, chatId, failureText(err, `chưa hoàn tác được: ${label}`, '/undo'));
  };

  let rows: unknown[][];
  try {
    rows = await readTableRows(env, year, last.tableName);
  } catch (err) {
    await keepForRetry(err);
    return;
  }

  // Tìm theo nội dung chứ không theo chỉ số đã lưu: dòng có thể đã đổi chỗ.
  // Thà không hoàn tác còn hơn xoá nhầm dòng khác.
  const row = { category: last.tableName.replace(/_\d+$/, '') as CategoryKey, values: expected };
  const index = findOwnRow(rows, expected, await countOthers(
    env.DB, await entryIdByContent(env.DB, chatId, last.tableName, last.valuesJson), row,
  ));

  if (index === null) {
    await sendMessage(
      env, chatId,
      `⚠️ Không thấy dòng nào khớp khoản vừa ghi (${label}) ` +
      'trong bảng. Không hoàn tác để tránh xoá nhầm — bạn sửa tay trong Excel giúp.',
    );
    return;
  }

  try {
    await deleteRow(env, year, last.tableName, index);
  } catch (err) {
    await keepForRetry(err);
    return;
  }
  await sendMessage(env, chatId, `↩️ Đã hoàn tác: ${label}`);

  // Gỡ nút dưới tin ✅ của khoản vừa xoá: còn nút thì bấm tiếp sẽ sửa nhầm khoản giống hệt.
  const entry = await claimEntryByContent(env.DB, chatId, last.tableName, last.valuesJson);
  await recordChange(env.DB, entry?.id ?? null, { from: row }).catch((err) => console.error('chua cap nhat duoc bang khoan:', err));
  await eventStatement(env.DB, {
    entryId: entry?.id ?? null, chatId, action: 'undone',
    detail: { where: 'excel', table: last.tableName, values: expected },
  }).run();
  if (entry) await editButtons(env, chatId, entry.messageId);
}
