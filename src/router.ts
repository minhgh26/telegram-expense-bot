import type { Env } from './env';
import { hasWorkbook } from './graph/workbook-year';
import { askAmount, resolveAmount } from './handlers/ambiguous';
import { handleDue, handlePaidButton } from './handlers/due';
import { handleMonth, handleToday } from './handlers/query';
import { handleReauth } from './handlers/reauth';
import { handleUndo } from './handlers/undo';
import { type ExactEntry, writeOrQueue } from './handlers/write';
import { handleYear } from './handlers/year';
import { parseMessage } from './parse/message';
import { loadNote } from './note';
import { sendMessage } from './telegram/api';
import { helpText } from './telegram/format';

export interface TelegramUpdate {
  message?: { chat: { id: number }; from?: { id: number }; text?: string; date: number };
  callback_query?: {
    id: string; from: { id: number }; data?: string;
    message?: { chat: { id: number } };
  };
}

export async function handleUpdate(
  env: Env, update: TelegramUpdate, origin: string,
): Promise<void> {
  const cb = update.callback_query;
  if (cb?.data?.startsWith('a:') && cb.message) {
    await resolveAmount(env, cb.id, cb.message.chat.id, cb.data);
    return;
  }

  if (cb?.data?.startsWith('han:') && cb.message) {
    await handlePaidButton(env, cb.id, cb.message.chat.id, cb.data);
    return;
  }

  const msg = update.message;
  if (!msg?.text) return;

  const chatId = msg.chat.id;
  const text = msg.text.trim();

  if (/^\/help\b/i.test(text)) {
    await sendMessage(env, chatId, helpText(await loadNote(env)));
    return;
  }
  if (/^\/undo\b/i.test(text)) { await handleUndo(env, chatId); return; }
  if (/^\/today\b/i.test(text)) { await handleToday(env, chatId); return; }
  const thang = /^\/thang(?:@\w+)?(?:\s+(.*))?$/is.exec(text);
  if (thang) { await handleMonth(env, chatId, thang[1] ?? ''); return; }
  const han = /^\/han(?:@\w+)?(?:\s+(.*))?$/is.exec(text);
  if (han) { await handleDue(env, chatId, han[1] ?? ''); return; }
  const nam = /^\/nam(?:@\w+)?(?:\s+(.*))?$/is.exec(text);
  if (nam) { await handleYear(env, chatId, nam[1] ?? ''); return; }
  // Đặt trên loadNote: /reauth phải chạy được đúng lúc bot không còn quyền đọc.
  if (/^\/reauth\b/i.test(text)) { await handleReauth(env, chatId, origin); return; }

  const note = await loadNote(env);
  const parsed = parseMessage(
    text, Date.now(), note.shortcodes, (year) => hasWorkbook(env, year),
  );
  if (!parsed.ok) {
    await sendMessage(env, chatId, `⚠️ ${parsed.error}`);
    return;
  }

  const { entry } = parsed;

  if (entry.amount.kind === 'ambiguous') {
    await askAmount(env, chatId, entry, entry.amount.low, entry.amount.high);
    return;
  }

  const exact: ExactEntry = {
    ...entry, amount: entry.amount.amount,
  };
  await writeOrQueue(env, chatId, exact);
}
