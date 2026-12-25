import {
  claimEntryByContent, restoreLastWrite, takeLastWrite, takeNewestQueued,
} from '../db';
import type { Env } from '../env';
import { findRowIndex } from '../graph/find-row';
import type { RowValues } from '../graph/sheet';
import { deleteRow, readTableRows } from '../graph/workbook';
import { serialYear } from '../parse/date';
import { decodeStoredEntry } from '../parse/message';
import { editButtons, sendMessage } from '../telegram/api';
import { esc, formatVND } from '../telegram/format';
import { failureText } from './failure';
import { describeEntry, type ExactEntry } from './write';

export async function handleUndo(env: Env, chatId: number): Promise<void> {
  // Khoản gần nhất có thể còn nằm trong hàng đợi ghi lại. Không xét nó trước thì /undo xoá
  // nhầm khoản cũ hơn trong Excel, còn khoản người dùng muốn bỏ vẫn được ghi sau đó.
  const queued = await takeNewestQueued(env.DB, chatId);
  if (queued !== null) {
    const entry = decodeStoredEntry<ExactEntry>(queued);
    await sendMessage(env, chatId, `↩️ Đã bỏ khoản đang chờ ghi: ${describeEntry(entry)}`);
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
  const index = findRowIndex(rows, expected);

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
  if (entry) await editButtons(env, chatId, entry.messageId);
}
