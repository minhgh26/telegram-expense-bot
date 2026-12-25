import { CATEGORIES, type CategoryKey, sheetName, tableName } from '../config';
import { clearLastWrite, enqueue, logWrite, newEntryId, setLastWrite } from '../db';
import type { Env } from '../env';
import { AuthExpiredError } from '../graph/auth';
import type { RowValues } from '../graph/sheet';
import { computeTotals, type Totals } from '../graph/totals';
import { appendRow, fixDateFormat, readSheet } from '../graph/workbook';
import { toExcelSerial, vnToday } from '../parse/date';
import type { ParsedEntry } from '../parse/message';
import { sendMessage } from '../telegram/api';
import { confirmation, entryLine } from '../telegram/format';
import { attachEntryButtons } from './entry-buttons';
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

export async function performWrite(
  env: Env, chatId: number, e: ExactEntry,
): Promise<void> {
  const { table, sheet } = destinationOf(e);
  // Bản ghi vào Excel và bản lưu để /undo đối chiếu PHẢI là cùng một mảng — dựng
  // hai lần thì một chỗ đổi mà quên chỗ kia sẽ khiến /undo xoá nhầm dòng.
  const values = buildRow(e);
  const [description, serial] = values;

  // Đọc TRƯỚC khi ghi: OneDrive có thể trả bản sheet cũ ngay sau lệnh ghi (chưa xác
  // minh), nên tổng được tự cộng khoản vừa ghi. Lỗi ở đây ném ra trước khi có dòng nào vào Excel.
  const before = await readSheet(env, e.date.y, sheet);

  // Xoá bản ghi /undo của khoản trước TRƯỚC khi có dòng mới: nếu lưu bản ghi mới lỗi, /undo
  // báo không còn gì thay vì xoá nhầm khoản trước. Lỗi ở đây ném ra trước khi có dòng nào.
  await clearLastWrite(env.DB, chatId);

  const index = await appendRow(env, e.date.y, table, values);

  // Từ đây dòng đã nằm trong Excel: lỗi chỉ được log, KHÔNG ném ra. Ném ra thì writeOrQueue
  // và cron đưa khoản vào hàng đợi rồi ghi lại → hai dòng trùng nhau.
  const logLate = (việc: string) => (err: unknown) =>
    console.error(`khoản đã vào Excel ở dòng ${index}, lỗi ${việc}:`, err);

  await Promise.all([
    fixDateFormat(env, e.date.y, table, index).catch(logLate('đổi định dạng ngày')),
    setLastWrite(env.DB, chatId, {
      sheet, tableName: table, rowIndex: index,
      valuesJson: JSON.stringify(values),
    }).catch(logLate('lưu dòng cho /undo')),
    logWrite(env.DB, {
      tableName: table, rowIndex: index,
      description, amount: e.amount, dateSerial: serial,
    }).catch(logLate('ghi nhật ký')),
  ]);

  let messageId: number | null = null;
  try {
    const label = CATEGORIES[e.category].label;
    // Tổng theo ngày CỦA KHOẢN VỪA GHI, không phải hôm nay — để con số hiện ra
    // luôn chứa khoản vừa ghi, kể cả khi ghi lùi ngày. Khoản chi lấy từ cờ `spend` của nhóm.
    const totals = computeTotals(before, label, serial, {
      amount: e.amount, spend: CATEGORIES[e.category].spend,
    });

    messageId = await sendMessage(env, chatId, confirmationOf(e, totals));
  } catch (err) {
    logLate('gửi tin xác nhận')(err);
  }

  // Dọn SAU tin xác nhận và không bao giờ ném ra ngoài: ném ra là khoản bị đẩy vào hàng
  // đợi ghi lại và ghi trùng dù nó đã nằm trong Excel.
  await tidyTable(env, chatId, e.date.y, table);

  // Nút chỉ hiện SAU khi dọn xong: bấm lúc bảng đang được sắp thì chỉ số dòng vừa tìm
  // có thể trỏ sang khoản khác.
  if (messageId !== null) {
    await attachEntryButtons(env, {
      id: newEntryId(), chatId, messageId,
      tableName: table, valuesJson: JSON.stringify(values), entryJson: JSON.stringify(e),
    }).catch(logLate('gắn nút dưới tin xác nhận'));
  }
}

/**
 * Mọi đường nhận khoản (gõ đủ số tiền, chọn nút số tiền mơ hồ) đi qua đây: lỗi Graph
 * hay hết quyền thì khoản vào hàng đợi ghi lại, không bao giờ mất. `lost` = không giữ lại được,
 * đã báo người dùng gõ lại.
 */
export async function writeOrQueue(
  env: Env, chatId: number, e: ExactEntry,
): Promise<'written' | 'queued' | 'lost'> {
  try {
    await performWrite(env, chatId, e);
    return 'written';
  } catch (err) {
    console.error('chua ghi duoc khoan:', err);
    const line = describeEntry(e);
    // Báo hỏng không được đổi kết quả: người gọi cần biết khoản đã được giữ lại hay đã mất.
    const tell = (html: string) => sendMessage(env, chatId, html)
      .catch((sendErr) => console.error('khong bao duoc cho nguoi dung:', sendErr));
    try {
      await enqueue(env.DB, chatId, JSON.stringify(e));
    } catch (queueErr) {
      console.error('khong dua duoc khoan vao hang doi:', queueErr);
      await tell(
        `❌ Chưa ghi được và cũng chưa giữ lại được khoản này, bạn gõ lại giúp:\n${line}`,
      );
      return 'lost';
    }
    await tell(
      err instanceof AuthExpiredError
        ? `🔑 Hết quyền OneDrive nên chưa ghi được, bot đã giữ khoản này lại:\n${line}\n\n`
          + 'Gửi /reauth để cấp quyền. Sau đó bot tự ghi trong khoảng 5 phút, bạn không phải gõ lại.'
        : `⏳ OneDrive đang lỗi nên chưa ghi được, bot đã giữ khoản này lại:\n${line}\n\n`
          + 'Bot tự thử lại mỗi 5 phút và báo khi xong, bạn không phải gõ lại.',
    );
    return 'queued';
  }
}
