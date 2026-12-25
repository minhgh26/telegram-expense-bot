import { type DeferredSource, VN_OFFSET_MS, sheetName } from '../config';
import {
  type PayDue, claimReminder, deletePayDue, listPayDue, releaseReminder, savePayDue,
} from '../db';
import type { Env } from '../env';
import { type DeferredSpending, deferredSpending } from '../graph/month';
import type { SheetData } from '../graph/sheet';
import { readSheet } from '../graph/workbook';
import { fromExcelSerial, toExcelSerial, vnToday } from '../parse/date';
import { type Statement, nextStatement, parseDueCommand } from '../parse/due';
import { sendMessage } from '../telegram/api';
import { dueListText, reminderText } from '../telegram/due';

/** Nhắc trước hạn bấy nhiêu ngày, từ giờ này trở đi (giờ VN). */
const LEAD_DAYS = 3;
const REMIND_HOUR = 9;
/** Tới giờ này vẫn chưa đọc được file thì nhắc không kèm số tiền: thà thiếu số còn hơn trễ hạn. */
const GIVE_UP_HOUR = 12;

/** Đọc sheet tháng, mỗi sheet một lần. Dùng LẦN LƯỢT, không song song — xem `handleMonth`. */
function sheetReader(env: Env) {
  const seen = new Map<string, SheetData>();
  return async (y: number, m: number): Promise<SheetData> => {
    const key = `${y}-${m}`;
    const sheet = seen.get(key) ?? await readSheet(env, y, sheetName(m));
    seen.set(key, sheet);
    return sheet;
  };
}

/** Cộng các khoản của một nguồn trong kỳ. Khoản nằm ở sheet tháng tiêu nên một kỳ vắt qua hai sheet. */
async function amountOf(
  read: ReturnType<typeof sheetReader>, source: DeferredSource, s: Statement,
): Promise<DeferredSpending> {
  const sum: DeferredSpending = { amount: 0, count: 0, undated: 0 };
  const end = fromExcelSerial(s.last);
  let { y, m } = fromExcelSerial(s.first);
  while (y < end.y || (y === end.y && m <= end.m)) {
    const part = deferredSpending(await read(y, m), source, s.first, s.last);
    sum.amount += part.amount;
    sum.count += part.count;
    sum.undated += part.undated;
    if (m === 12) { y += 1; m = 1; } else m += 1;
  }
  return sum;
}

/** `/han`: xem số cần trả, đặt ngày chốt và hạn trả, hoặc tắt nhắc một nguồn. */
export async function handleDue(env: Env, chatId: number, args: string): Promise<void> {
  const cmd = parseDueCommand(args);
  if (!cmd.ok) {
    await sendMessage(env, chatId, `⚠️ ${cmd.error}`);
    return;
  }
  for (const c of cmd.changes) {
    if ('off' in c) await deletePayDue(env.DB, c.source);
    else await savePayDue(env.DB, { ...c, chatId });
  }

  const today = vnToday(Date.now());
  const read = sheetReader(env);
  const items: { config: PayDue; statement: Statement; spending: DeferredSpending | null }[] = [];
  let failed = false;
  for (const config of await listPayDue(env.DB)) {
    const statement = nextStatement(config.cutoffDay, config.dueDay, today);
    let spending: DeferredSpending | null = null;
    // Một lượt đọc hỏng thì các lượt sau gần như chắc chắn hỏng theo: đừng bắt người dùng chờ.
    if (!failed) {
      try {
        spending = await amountOf(read, config.source, statement);
      } catch (err) {
        console.error('tinh so can tra that bai:', err);
        failed = true;
      }
    }
    items.push({ config, statement, spending });
  }
  await sendMessage(
    env, chatId, dueListText(items, toExcelSerial(today), cmd.changes.length > 0),
  );
}

/** Chạy theo cron: mỗi hạn trả nhắc đúng một lần. */
export async function remindDue(env: Env): Promise<void> {
  const now = Date.now();
  const hour = new Date(now + VN_OFFSET_MS).getUTCHours();
  if (hour < REMIND_HOUR) return;
  const today = vnToday(now);
  const serial = toExcelSerial(today);
  const read = sheetReader(env);

  for (const p of await listPayDue(env.DB)) {
    const s = nextStatement(p.cutoffDay, p.dueDay, today);
    // Chưa qua ngày chốt thì số tiền còn đổi: đợi, kể cả khi đã vào khoảng 3 ngày.
    if (p.remindedFor === s.due || serial < s.due - LEAD_DAYS) continue;
    if (serial <= s.last && serial < s.due) continue;

    let spending: DeferredSpending | null = null;
    try {
      spending = await amountOf(read, p.source, s);
    } catch (err) {
      console.error('tinh so can tra that bai:', err);
      if (hour < GIVE_UP_HOUR) continue;
    }

    if (!await claimReminder(env.DB, p.source, s.due)) continue;
    // Kỳ không có khoản nào thì không có gì để trả.
    if (spending && spending.count === 0 && spending.undated === 0) continue;
    const sent = await sendMessage(env, p.chatId, reminderText(p.source, s, serial, spending))
      .catch(() => false);
    if (!sent) await releaseReminder(env.DB, p.source);
  }
}
