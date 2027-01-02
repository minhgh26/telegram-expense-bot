import { DEFERRED_SOURCES, type DeferredSource, VN_OFFSET_MS, isDeferredSource, sheetName } from '../config';
import {
  type PayDue, claimMonthReminder, claimReminder, deletePayDue, listPayDue,
  releaseMonthReminder, releaseReminder, saveBalance, savePayDue, setPaidThrough,
} from '../db';
import type { Env } from '../env';
import { type DeferredSpending, deferredSpending } from '../graph/month';
import type { SheetData } from '../graph/sheet';
import { countRows, readMonthSheet } from './pending';
import { type VNDate, fromExcelSerial, toExcelSerial, vnToday } from '../parse/date';
import { type UnpostedRow, listUnposted } from '../unposted';
import {
  cutoffAfter, monthEnd, monthReminderStart, nextStatement, parseDueCommand, previousMonthEnd,
} from '../parse/due';
import { answerCallback, sendMessage } from '../telegram/api';
import {
  type DueItem, dueListText, monthReminderText, paidButton, paidText, reminderText, unpaidButton,
} from '../telegram/due';

/** Nhắc trước hạn bấy nhiêu ngày, từ giờ này trở đi (giờ VN). */
const LEAD_DAYS = 3;
const REMIND_HOUR = 9;
/** Tới giờ này vẫn chưa đọc được file thì nhắc không kèm số tiền: thà thiếu số còn hơn trễ hạn. */
const GIVE_UP_HOUR = 12;

/** Đọc sheet tháng, mỗi sheet một lần. Dùng LẦN LƯỢT, không song song — xem `handleMonth`. */
export function sheetReader(env: Env) {
  const seen = new Map<string, SheetData>();
  return async (y: number, m: number): Promise<SheetData> => {
    const key = `${y}-${m}`;
    const sheet = seen.get(key) ?? await readMonthSheet(env, y, m);
    seen.set(key, sheet);
    return sheet;
  };
}
type Reader = ReturnType<typeof sheetReader>;

/** Cộng các khoản của một nguồn trong [first, last]. Khoản nằm ở sheet tháng tiêu nên có thể vắt qua nhiều sheet. */
async function amountOf(
  read: Reader, source: DeferredSource, first: number, last: number,
): Promise<DeferredSpending> {
  const sum: DeferredSpending = { amount: 0, count: 0, undated: 0 };
  if (first > last) return sum;
  const end = fromExcelSerial(last);
  let { y, m } = fromExcelSerial(first);
  while (y < end.y || (y === end.y && m <= end.m)) {
    const part = deferredSpending(await read(y, m), source, first, last);
    sum.amount += part.amount;
    sum.count += part.count;
    sum.undated += part.undated;
    if (m === 12) { y += 1; m = 1; } else m += 1;
  }
  return sum;
}

/** Khoản chưa bút toán: tiêu ngày `date` nhưng tính như tiêu ngày `at`, ngày đầu của kỳ sau. */
interface Moved { date: number; at: number; amount: number; inBalance: boolean }

/** Các khoản chưa bút toán của một nguồn còn phải trả, trong số khoản tiêu đến hết ngày `through`. */
async function movedRows(
  read: Reader, { source, cutoffDay, paidThrough, balance }: PayDue, unposted: UnpostedRow[], through: number,
): Promise<Moved[]> {
  const moved: Moved[] = [];
  const seen = new Map<string, number>();
  for (const { values } of unposted.filter((u) => u.source === source)) {
    const [, date, amount] = values;
    const at = cutoffAfter(cutoffDay, date) + 1;
    if (date > through || at <= paidThrough) continue;
    const old = balance && date < balance.serial ? balance : null;
    // Nợ cũ đặt sau khi khoản này đã vào kỳ sau: số ngân hàng báo có nó rồi.
    if (old && at <= old.serial) continue;
    // Chỉ dời khoản đang thật sự nằm trên sheet.
    const key = JSON.stringify(values);
    const nth = (seen.get(key) ?? 0) + 1;
    seen.set(key, nth);
    const { y, m } = fromExcelSerial(date);
    if (countRows(await read(y, m), values) < nth) continue;
    moved.push({ date, at, amount, inBalance: old !== null && old.amount >= amount });
  }
  return moved;
}

/** Số chưa trả trong [first, last]: khoản đã ghi sau mốc đã trả, cộng nợ cũ nếu ngày đặt nằm trong khoảng này. */
async function owedIn(
  read: Reader, { source, paidThrough, balance }: PayDue, moved: Moved[], first: number, last: number,
): Promise<DeferredSpending> {
  const from = Math.max(first, paidThrough + 1);
  const sum = await amountOf(read, source, from, last);
  for (const r of moved) {
    if (r.date >= from && r.date <= last) { sum.amount -= r.amount; sum.count -= 1; }
    if (r.at >= first && r.at <= last) { sum.amount += r.amount; sum.count += 1; }
  }
  if (balance && balance.serial >= first && balance.serial <= last) {
    const left = moved.reduce((n, r) => (r.inBalance ? n - r.amount : n), balance.amount);
    if (left) { sum.amount += left; sum.count += 1; }
  }
  return sum;
}

/** Số chưa trả của từng nguồn, tính các khoản đến hết ngày `through`. `amounts` null = chưa đọc được file. */
export async function dueItems(
  read: Reader, configs: PayDue[], unposted: UnpostedRow[], today: VNDate, through: number,
): Promise<DueItem[]> {
  const items: DueItem[] = [];
  let failed = false;
  for (const config of configs) {
    const statement = nextStatement(config.cutoffDay, config.rule, today);
    const first = config.paidThrough + 1;
    let amounts: DueItem['amounts'] = null;
    // Một lượt đọc hỏng thì các lượt sau gần như chắc chắn hỏng theo: đừng bắt người dùng chờ.
    if (!failed) {
      try {
        const moved = await movedRows(read, config, unposted, through);
        amounts = {
          unpaid: await owedIn(read, config, moved, first, through),
          statement: await owedIn(read, config, moved, statement.first, Math.min(through, statement.last)),
          older: await owedIn(read, config, moved, first, statement.first - 1),
          later: moved.reduce((sum, r) => (r.at > through ? sum + r.amount : sum), 0),
        };
      } catch (err) {
        console.error('tinh so can tra that bai:', err);
        failed = true;
      }
    }
    items.push({ config, statement, amounts });
  }
  return items;
}

/** Đặt hay đổi ngày chốt và hạn trả. Tin nhắc gửi về `chatId`. */
export async function setSchedule(
  env: Env, chatId: number, s: Pick<PayDue, 'source' | 'cutoffDay' | 'rule'>,
): Promise<void> {
  // Người dùng thường trả hết nợ vào cuối tháng: nguồn mới coi như đã trả hết tháng trước.
  await savePayDue(env.DB, { ...s, chatId, paidThrough: previousMonthEnd(vnToday(Date.now())) });
}

/**
 * Đặt số đang nợ hôm nay theo số ngân hàng báo. Khoản đã ghi của hôm nay nằm trong số đó rồi nên
 * trừ ra: nhờ vậy khoản ghi thêm trong hôm nay vẫn được cộng. Số này thuộc kỳ sao kê chứa hôm nay.
 */
async function setOwed(env: Env, read: Reader, source: DeferredSource, owed: number, today: number) {
  const logged = await amountOf(read, source, today, today);
  await saveBalance(env.DB, source, today, owed - logged.amount);
}

/** `/han`: xem số chưa trả, đặt lịch, đặt số đang nợ, hoặc tắt nhắc một nguồn. */
export async function handleDue(env: Env, chatId: number, args: string): Promise<void> {
  const cmd = parseDueCommand(args);
  if (!cmd.ok) {
    await sendMessage(env, chatId, `⚠️ ${cmd.error}`);
    return;
  }
  const today = vnToday(Date.now());
  const serial = toExcelSerial(today);
  const read = sheetReader(env);
  const known = new Set((await listPayDue(env.DB)).map((p) => p.source));
  for (const c of cmd.changes) {
    if (!('owed' in c)) { if ('off' in c) known.delete(c.source); else known.add(c.source); continue; }
    if (!known.has(c.source)) {
      await sendMessage(env, chatId,
        `⚠️ Chưa đổi gì: ${DEFERRED_SOURCES[c.source].label} chưa có ngày chốt. Đặt ngày chốt trước, ví dụ <code>/han ${c.source} 7 55 ngày</code>.`);
      return;
    }
  }
  if (cmd.changes.some((c) => 'owed' in c)) {
    try {
      await read(today.y, today.m);
    } catch (err) {
      console.error('doc so de dat du no that bai:', err);
      await sendMessage(env, chatId, '⚠️ Chưa đọc được file Excel nên chưa đổi gì. Bạn gửi lại sau ít phút.');
      return;
    }
  }
  for (const c of cmd.changes) {
    if ('off' in c) await deletePayDue(env.DB, c.source);
    else if ('owed' in c) await setOwed(env, read, c.source, c.owed, serial);
    else await setSchedule(env, chatId, c);
  }

  const configs = await listPayDue(env.DB);
  const items = await dueItems(read, configs, await listUnposted(env.DB), today, serial);
  const owing = items.some((i) => i.amounts && i.amounts.unpaid.count > 0);
  await sendMessage(
    env, chatId, dueListText(items, serial, cmd.changes.length > 0),
    // Nút chỉ chốt đến hết hôm qua: khoản ghi thêm trong hôm nay không bị coi là đã trả.
    owing ? paidButton(serial - 1) : undefined,
  );
}

/** Nút dưới tin nhắc: `han:paid:<serial>[:<nguồn>]` hoặc `han:unpaid:<serial>[:<nguồn>]`. */
export async function handlePaidButton(
  env: Env, callbackId: string, chatId: number, data: string,
): Promise<void> {
  const [, action, raw, only] = data.split(':');
  const through = Number(raw);
  const configs = (await listPayDue(env.DB)).filter((p) => !only || p.source === only);
  if (!Number.isInteger(through) || !configs.length) {
    await answerCallback(env, callbackId, 'Nút này không còn dùng được.');
    return;
  }
  const paid = action === 'paid';
  // Bấm lại nút của tin cũ không được kéo lùi mốc đã trả.
  const changed = configs.filter((p) => !paid || p.paidThrough < through);
  for (const p of changed) await setPaidThrough(env.DB, p.source, through);
  await answerCallback(env, callbackId, 'Đã ghi nhận');
  const source = only && isDeferredSource(only) ? only : null;
  const before = Math.min(...changed.map((p) => p.paidThrough));
  await sendMessage(
    env, chatId, paidText(source, through, paid),
    paid && changed.length ? unpaidButton(before, source) : undefined,
  );
}

/**
 * Tin gộp mỗi sáng từ ngày 28 tới cuối tháng: số chưa trả của mọi nguồn, kể cả phần chưa chốt
 * sao kê. Bấm Đã trả hết trong đợt này thì nguồn đó thôi được nhắc tới hết tháng.
 */
async function remindMonth(
  env: Env, read: Reader, all: Awaited<ReturnType<typeof listPayDue>>,
  today: VNDate, hour: number,
): Promise<void> {
  const serial = toExcelSerial(today);
  const start = monthReminderStart(today);
  if (serial < start || all.every((p) => p.monthRemindedFor === serial)) return;
  // Nút chốt đến hết hôm trước, nên bấm ngay ngày đầu của đợt cho mốc start - 1.
  const configs = all.filter((p) => p.paidThrough < start - 1);
  if (!configs.length) return;
  const through = serial - 1;
  const items = await dueItems(read, configs, await listUnposted(env.DB), today, through);
  if (items.some((i) => !i.amounts) && hour < GIVE_UP_HOUR) return;
  if (!await claimMonthReminder(env.DB, serial)) return;
  const nothing = items.every(
    (i) => i.amounts && i.amounts.unpaid.count === 0 && i.amounts.unpaid.undated === 0,
  );
  if (nothing) return;
  const sent = await sendMessage(
    env, configs[0]!.chatId, monthReminderText(items, through), paidButton(through),
  ).catch(() => false);
  if (!sent) await releaseMonthReminder(env.DB);
}

/** Lưới an toàn: kỳ đã chốt mà chưa trả thì nhắc mỗi sáng từ 3 ngày trước hạn tới ngày hạn. */
async function remindStatements(
  env: Env, read: Reader, configs: Awaited<ReturnType<typeof listPayDue>>,
  today: VNDate, hour: number,
): Promise<void> {
  const serial = toExcelSerial(today);
  for (const p of configs) {
    const s = nextStatement(p.cutoffDay, p.rule, today);
    if (p.remindedFor === serial || serial < s.due - LEAD_DAYS) continue;
    // Chưa qua ngày chốt thì số tiền còn đổi: đợi.
    if (serial <= s.last && serial < s.due) continue;
    // Tin gộp cuối tháng đang nhắc và vẫn kịp trước hạn: để tin đó nhắc.
    if (monthEnd(today) < s.due) continue;

    let spending: DeferredSpending | null = null;
    try {
      const moved = await movedRows(read, p, await listUnposted(env.DB), s.last);
      spending = await owedIn(read, p, moved, s.first, s.last);
    } catch (err) {
      console.error('tinh so can tra that bai:', err);
      if (hour < GIVE_UP_HOUR) continue;
    }
    if (!await claimReminder(env.DB, p.source, serial)) continue;
    if (spending && spending.count === 0) continue;
    const sent = await sendMessage(
      env, p.chatId, reminderText(p.source, s, serial, spending), paidButton(s.last, p.source),
    ).catch(() => false);
    if (!sent) await releaseReminder(env.DB, p.source);
  }
}

/** Chạy theo cron: mỗi loại nhắc tối đa một tin một ngày, tới khi bấm Đã trả. */
export async function remindDue(env: Env): Promise<void> {
  const now = Date.now();
  const hour = new Date(now + VN_OFFSET_MS).getUTCHours();
  if (hour < REMIND_HOUR) return;
  const configs = await listPayDue(env.DB);
  if (!configs.length) return;
  const today = vnToday(now);
  const read = sheetReader(env);
  await remindMonth(env, read, configs, today, hour);
  await remindStatements(env, read, configs, today, hour);
}
