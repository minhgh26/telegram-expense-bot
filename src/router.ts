import type { Env } from './env';
import { hasWorkbook } from './graph/workbook-year';
import { askAmount, resolveAmount } from './handlers/ambiguous';
import { handleBackup } from './handlers/backup';
import { handleDue, handlePaidButton } from './handlers/due';
import { handleChart } from './handlers/chart';
import { handleFund, handleRecheckButton } from './handlers/fund';
import { handleEntryButton, handleNewAmount } from './handlers/edit';
import { handleMonth, handleToday } from './handlers/query';
import { handleReauth } from './handlers/reauth';
import { handleLogoutButton, handleWebCommand } from './handlers/web';
import { handleUndo } from './handlers/undo';
import { type ExactEntry, acceptMessage } from './handlers/write';
import { handleYear } from './handlers/year';
import { parseMessage } from './parse/message';
import { loadNote, noteAtHand } from './note';
import { sendMessage } from './telegram/api';
import { helpText } from './telegram/format';

export interface TelegramUpdate {
  message?: { chat: { id: number }; from?: { id: number }; text?: string; date: number };
  callback_query?: {
    id: string; from: { id: number }; data?: string;
    message?: { chat: { id: number }; message_id?: number };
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

  if (cb?.data?.startsWith('quy:') && cb.message) {
    await handleRecheckButton(env, cb.id, cb.message.chat.id, cb.data);
    return;
  }

  if (cb?.data?.startsWith('e:') && cb.message) {
    await handleEntryButton(env, cb.id, cb.message.chat.id, cb.data, cb.message.message_id);
    return;
  }

  if (cb?.data === 'web:out' && cb.message) {
    await handleLogoutButton(env, cb.id, cb.message.chat.id);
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
  const quy = /^\/quy(?:@\w+)?(?:\s+(.*))?$/is.exec(text);
  if (quy) { await handleFund(env, chatId, quy[1] ?? ''); return; }
  const bieudo = /^\/bieudo(?:@\w+)?(?:\s+(.*))?$/is.exec(text);
  if (bieudo) { await handleChart(env, chatId, bieudo[1] ?? ''); return; }
  const nam = /^\/nam(?:@\w+)?(?:\s+(.*))?$/is.exec(text);
  if (nam) { await handleYear(env, chatId, nam[1] ?? ''); return; }
  if (/^\/saoluu\b/i.test(text)) { await handleBackup(env, chatId, Date.now()); return; }
  const web = /^\/web(?:@\w+)?(?:\s+(.*))?$/is.exec(text);
  if (web) { await handleWebCommand(env, chatId, msg.from?.id, web[1] ?? '', origin); return; }
  // Đặt trên loadNote: /reauth phải chạy được đúng lúc bot không còn quyền đọc.
  if (/^\/reauth\b/i.test(text)) {
    // Cấp quyền xong, bot in refresh token vào chính chat này: trong nhóm thì ai cũng lấy được cả OneDrive.
    if (msg.from?.id !== chatId) await sendMessage(env, chatId, '⚠️ Lệnh /reauth chỉ dùng trong chat riêng với bot.');
    else await handleReauth(env, chatId, origin);
    return;
  }

  // Chữ không có lệnh chỉ có nghĩa khi vừa bấm "Sửa tiền": nó là số tiền mới.
  if (!text.startsWith('/') && await handleNewAmount(env, chatId, text)) return;

  const note = noteAtHand();
  const parsed = parseMessage(
    text, Date.now(), note.shortcodes, (year) => hasWorkbook(env, year),
  );
  if (!parsed.ok) {
    await sendMessage(env, chatId, `⚠️ ${parsed.error}`);
    return;
  }

  const entry = note.unavailable ? { ...parsed.entry, unexpanded: true } : parsed.entry;

  if (entry.amount.kind === 'ambiguous') {
    await askAmount(env, chatId, entry, entry.amount.low, entry.amount.high);
    return;
  }

  const exact: ExactEntry = {
    ...entry, amount: entry.amount.amount,
  };
  await acceptMessage(env, chatId, exact);
}
