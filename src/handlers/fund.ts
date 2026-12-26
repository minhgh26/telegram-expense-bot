import { DEFERRED_SOURCES, type DeferredSource, VN_OFFSET_MS, sheetName } from '../config';
import { listPayDue } from '../db';
import type { Env } from '../env';
import {
  type FundCheck, claimFundReminder, lastFundCheck, releaseFundReminder, saveFundCheck,
  startFundReminder, stopFundReminder,
} from '../fund';
import {
  HABIT_DAYS, type LedgerRow, cluesFor, compareFund, flowOf, ledgerRows, matchesSummary, unpaidOf,
} from '../graph/fund';
import { hasWorkbook, missingWorkbookText } from '../graph/workbook-year';
import { fromExcelSerial, toExcelSerial, vnToday } from '../parse/date';
import { type Balances, parseFundCommand } from '../parse/fund';
import { answerCallback, sendMessage } from '../telegram/api';
import {
  firstCheckText, fundReminderText, fundText, fundUsageText, isMatch, recheckButton,
} from '../telegram/fund';
import { sheetReader } from './due';
import { failureText } from './failure';

/** Chủ nhật, từ 20 giờ (giờ VN): cuối ngày thì khoản trong ngày gần như đã ghi đủ. */
const REMIND_WEEKDAY = 0;
const REMIND_HOUR = 20;

const todaySerial = () => toExcelSerial(vnToday(Date.now()));

/** Sổ của mọi tháng từ ngày `first` đến ngày `last`. Đọc lần lượt, mỗi sheet một lần. */
function ledgerReader(env: Env) {
  const read = sheetReader(env);
  return async (first: number, last: number) => {
    const rows: LedgerRow[] = [];
    const mismatched: string[] = [];
    const end = fromExcelSerial(last);
    let { y, m } = fromExcelSerial(first);
    while (y < end.y || (y === end.y && m <= end.m)) {
      const sheet = await read(y, m);
      rows.push(...ledgerRows(sheet));
      if (!matchesSummary(sheet)) mismatched.push(sheetName(m));
      if (m === 12) { y += 1; m = 1; } else m += 1;
    }
    return { rows, mismatched };
  };
}

/** Lưu số dư của ngày `day` rồi báo lệch so với lần kiểm trước. Đọc sổ hỏng thì không lưu gì. */
async function check(env: Env, chatId: number, day: number, balances: Balances): Promise<void> {
  const { y } = fromExcelSerial(day);
  if (!hasWorkbook(env, y)) {
    await sendMessage(env, chatId, `⚠️ ${missingWorkbookText(y)}`);
    return;
  }
  const read = ledgerReader(env);
  const before = await lastFundCheck(env.DB, day);
  const paid = Object.fromEntries((await listPayDue(env.DB)).map((p) => [p.source, p.paidThrough]));

  let ledger: Awaited<ReturnType<typeof read>>;
  try {
    // Cần cả các khoản thẻ từ mốc đã trả cũ: chúng là số tiền vừa trả.
    const starts = before
      ? [before.day, ...Object.values({ ...paid, ...before.paid }).map((p) => p + 1)] : [];
    ledger = await read(Math.min(day, ...starts), day);
  } catch (err) {
    console.error('doc so de kiem quy that bai:', err);
    await sendMessage(env, chatId, failureText(err, 'chưa kiểm quỹ được, số dư chưa được lưu', '/quy kèm ba số dư'));
    return;
  }
  const now: FundCheck = { day, balances, paid, dayFlow: flowOf(ledger.rows, day, day) };
  await saveFundCheck(env.DB, now);
  if (!before) {
    await sendMessage(env, chatId, firstCheckText(now));
    return;
  }

  const result = compareFund(ledger.rows, before, now);
  let history = ledger.rows;
  if (result.gap < 0 && !isMatch(result.gap)) {
    try {
      history = (await read(Math.min(before.day + 1 - HABIT_DAYS, ...Object.values(before.paid)), day)).rows;
    } catch (err) {
      // Không có sổ tháng trước thì chỉ mất phần gợi ý theo thói quen.
      console.error('doc so cu de goi y that bai:', err);
    }
  }
  const inPeriod = ledger.rows.filter((r) => r.date !== null && r.date >= before.day && r.date <= day);
  await sendMessage(env, chatId, fundText({
    before, now, result, mismatched: ledger.mismatched,
    clues: isMatch(result.gap) ? [] : cluesFor(history, before, now, result.gap),
    maybePaid: unpaidOf(ledger.rows, now).filter(([, n]) => n <= -result.gap * 1.02),
    unscheduled: (Object.keys(DEFERRED_SOURCES) as DeferredSource[])
      .filter((s) => paid[s] === undefined && inPeriod.some((r) => r.source === s)),
    undated: ledger.rows.reduce((n, r) => n + (r.date === null ? r.amount : 0), 0),
  }), isMatch(result.gap) ? undefined : recheckButton(day));
}

/** `/quy`: nhập số dư thật, xem cách nhập, hoặc tắt nhắc. */
export async function handleFund(env: Env, chatId: number, args: string): Promise<void> {
  const cmd = parseFundCommand(args);
  if (cmd.kind === 'error') { await sendMessage(env, chatId, `⚠️ ${cmd.error}`); return; }
  if (cmd.kind === 'show') { await sendMessage(env, chatId, fundUsageText); return; }
  if (cmd.kind === 'off') {
    await stopFundReminder(env.DB);
    await sendMessage(env, chatId, '✅ Đã tắt nhắc kiểm quỹ. Gửi /quy kèm ba số dư là bật lại.');
    return;
  }
  await startFundReminder(env.DB, chatId);
  await check(env, chatId, todaySerial(), cmd.balances);
}

/**
 * Nút Tính lại: `quy:<serial>`. Chỉ nhận trong ngày kiểm và hôm sau, vì nó coi mọi khoản và lần trả thẻ
 * đã có trong sổ là xảy ra trước lúc xem số dư.
 */
export async function handleRecheckButton(
  env: Env, callbackId: string, chatId: number, data: string,
): Promise<void> {
  const day = Number(data.split(':')[1]);
  const today = todaySerial();
  const last = await lastFundCheck(env.DB, today + 1);
  if (!last || last.day !== day || today > day + 1) {
    await answerCallback(env, callbackId, 'Số dư này đã cũ. Bạn gửi /quy với số dư mới nhé.');
    return;
  }
  await answerCallback(env, callbackId, 'Đang tính lại');
  await check(env, chatId, day, last.balances);
}

/** Chạy theo cron: tối Chủ nhật một tin, trừ khi hôm đó đã kiểm. */
export async function remindFund(env: Env): Promise<void> {
  const vn = new Date(Date.now() + VN_OFFSET_MS);
  if (vn.getUTCDay() !== REMIND_WEEKDAY || vn.getUTCHours() < REMIND_HOUR) return;
  const today = todaySerial();
  if ((await lastFundCheck(env.DB, today + 1))?.day === today) return;
  const chatId = await claimFundReminder(env.DB, today);
  if (chatId === null) return;
  const sent = await sendMessage(env, chatId, fundReminderText).catch(() => null);
  if (sent === null) await releaseFundReminder(env.DB);
}
