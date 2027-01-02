import { CATEGORIES, type CategoryKey, DEFERRED_SOURCES, isCategory, sheetName } from '../config';
import {
  awaitAmount, awaitedEntryId, claimEntry, type EntryRecord, getEntry, moveLastWrite, putEntry,
  stopAwaitingAmount,
} from '../db';
import type { Env } from '../env';
import { withExcel } from '../graph/excel';
import { findOwnRow } from '../graph/find-row';
import type { RowValues } from '../graph/sheet';
import { isSortedByDate } from '../graph/tidy-plan';
import { computeTotals } from '../graph/totals';
import {
  appendRow, deleteRow, fixDateFormat, readSheet, readTableRows, updateAmount, updateRow,
} from '../graph/workbook';
import { countOthers, noteHandEdit, recordChange, replacementOf, unreadSince } from '../ledger';
import { parseAmount } from '../parse/amount';
import { type Version, sameVersion, versionInExcel, versionOf } from '../history';
import { type EntryEvent, type Queued, changeQueued, dropQueued, eventStatement, findQueued } from '../queue';
import { answerCallback, editButtons, editMessage, sendMessage } from '../telegram/api';
import { dm, esc, formatVND } from '../telegram/format';
import { attachEntryButtons, canMoveTo, categoryKeyboard, entryKeyboard } from './entry-buttons';
import { tidyTable } from './tidy';
import {
  buildRow, confirmationOf, destinationOf, type ExactEntry, processQueued, recordOf, savedText,
} from './write';

const STALE_READ_RETRY_MS = 2000;
const GONE = 'Khoản này đã hoàn tác hoặc đang được sửa.';
const BUSY = 'Bot đang ghi khoản khác vào Excel, bạn thử lại sau ít giây.';
/** Chờ khoản đang ghi dở xong rồi mới sửa. Đủ cho một lượt ghi chậm nhất từng đo (24 giây). */
export const EDIT_WAIT_MS = 25_000;
/** Trang web tự bỏ sau 60 giây và Cloudflare có thể cắt lượt chạy khi mất kết nối: chờ ngắn thì còn đủ giờ sửa cho xong. */
export const WEB_WAIT_MS = 10_000;

const entryOf = (r: EntryRecord) => JSON.parse(r.entryJson) as ExactEntry;
const labelOf = (e: ExactEntry) => `${esc(e.description)} · ${formatVND(e.amount)}`;

/** Dòng Excel của khoản, để cập nhật bảng khoản trong D1. */
const rowOf = (e: ExactEntry) => ({ category: e.category, values: buildRow(e) });

/** Bản ghi của cùng khoản đó sau khi sửa. */
const after = (r: EntryRecord, e: ExactEntry) => recordOf(r.id, r.chatId, r.messageId, e);

/**
 * Chỉ số dòng của khoản, `null` nếu không có dòng nào khớp. Bot luôn sắp bảng theo ngày
 * trước khi hiện nút, nên bản đọc chưa sắp có thể là bản cũ: chờ rồi đọc lại một lần.
 */
async function locateRow(env: Env, r: EntryRecord): Promise<number | null> {
  const year = entryOf(r).date.y;
  let rows = await readTableRows(env, year, r.tableName);
  if (!isSortedByDate(rows)) {
    await new Promise((done) => setTimeout(done, STALE_READ_RETRY_MS));
    rows = await readTableRows(env, year, r.tableName);
  }
  return findOwnRow(rows, JSON.parse(r.valuesJson) as RowValues, await countOthers(env.DB, r.id, rowOf(entryOf(r))));
}

/**
 * Dòng của khoản kể cả khi đã bị sửa tay: tìm theo nội dung mới mà bot đã nhận ra, không có thì theo nội dung
 * bot ghi (người dùng vừa sửa trả lại, hoặc bản chép cũ hơn). Trả về bản ghi mang đúng nội dung của dòng.
 */
async function locateEntry(env: Env, r: EntryRecord): Promise<{ r: EntryRecord; index: number } | null> {
  const e = entryOf(r);
  const now = await versionInExcel(env.DB, r.id);
  const edited = now && !sameVersion(now, versionOf(e)) ? after(r, { ...e, ...now }) : null;
  if (edited) {
    const index = await locateRow(env, edited);
    if (index !== null) {
      // Chỉ khi đã thấy dòng: /undo mà trỏ vào nội dung chưa thấy thì có thể xoá nhầm khoản khác.
      await moveLastWrite(env.DB, r.chatId, r, edited);
      return { r: edited, index };
    }
  }
  const index = await locateRow(env, r);
  if (index === null) return null;
  // Bản chép còn giữ nội dung sửa tay lần trước: đưa nó về đúng dòng vừa thấy, rồi mới sửa tiếp.
  if (edited) await noteHandEdit(env.DB, r.chatId, r.id, rowOf(entryOf(edited)), rowOf(e));
  return { r, index };
}

/**
 * Vì sao chưa lấy lại được khoản không còn trong Excel, `null` = lấy lại được. Dòng "bị xoá tay" có thể vẫn còn
 * đó (vừa bấm Ctrl+Z, sửa hai ô một lúc, dời sang tháng khác): ghi lại thì khoản bị trùng và tổng bị cộng hai lần.
 */
export async function whyNotRestore(
  env: Env, chatId: number, id: string, { byHand, step }: { byHand: ExactEntry | null; step: number },
): Promise<string | null> {
  if (!byHand) return null;
  const other = await replacementOf(env.DB, step);
  if (other) {
    return `Có thể khoản này vẫn còn trong Excel, ở ${sheetName(other.month)}: ${other.description} · `
      + `${formatVND(other.amount)}. Bot chưa ghi lại để tránh trùng. Nếu đó là khoản khác, bạn ghi khoản này như một khoản mới.`;
  }
  if (await unreadSince(env.DB, byHand.date.y, step)) {
    return 'Bot đang đọc lại cả file Excel để chắc dòng này không bị dời sang tháng khác. Bạn bấm lại sau khoảng 10 phút.';
  }
  try {
    const there = await withExcel(env, WEB_WAIT_MS, async (excel) =>
      await locateRow(excel, recordOf(id, chatId, 0, byHand)) !== null);
    if (there === null) return BUSY;
    return there ? 'Dòng này đang có trong Excel rồi. Khoảng 5 phút nữa trang sẽ hiện đúng.' : null;
  } catch (err) {
    console.error('chua xem duoc dong da xoa tay:', err);
    return 'Chưa đọc được Excel nên chưa lấy lại được. Bạn thử lại sau ít phút.';
  }
}

/**
 * Khung chung của ba việc sửa: giành khoản (bấm hai lần thì lượt sau bị từ chối), tìm dòng,
 * rồi chạy `change`. `change` gọi `touching()` ngay trước lệnh đầu tiên làm đổi file, và tự lưu lại
 * khoản khi xong. Hỏng giữa chừng thì khoản cũ được trả lại để nút còn dùng được.
 *
 * Khoản chưa vào Excel thì `waiting` sửa ngay trong hàng đợi, không cần OneDrive. Cả hai chạy khi giữ
 * khoá, nên khoản không thể vào Excel trong lúc đang được sửa.
 *
 * Trả về câu báo ngắn cho nút vừa bấm.
 */
async function changeEntry(
  env: Env, chatId: number, id: string,
  waiting: (r: EntryRecord, it: Queued) => Promise<string>,
  change: (excel: Env, r: EntryRecord, index: number, touching: () => void) => Promise<string>,
  waitMs = EDIT_WAIT_MS,
): Promise<string> {
  return await withExcel(env, waitMs, (excel) => changeLocked(excel, chatId, id, waiting, change)) ?? BUSY;
}

async function changeLocked(
  env: Env, chatId: number, id: string,
  waiting: Parameters<typeof changeEntry>[3], change: Parameters<typeof changeEntry>[4],
): Promise<string> {
  const it = await findQueued(env.DB, chatId, id);
  // Lượt ghi trước đứt giữa chừng nên chưa rõ dòng đã vào Excel chưa: ghi cho xong rồi mới sửa.
  if (it && it.entry.before !== undefined && await processQueued(env, it) !== 'written') {
    return 'OneDrive đang lỗi, chưa sửa được. Bạn bấm lại sau ít phút.';
  }
  let r = await claimEntry(env.DB, chatId, id);
  if (!r) return GONE;
  if (it && it.entry.before === undefined) {
    try {
      return await waiting(r, it);
    } catch (err) {
      await putEntry(env.DB, r);
      throw err;
    }
  }

  let touched = false;
  try {
    const found = await locateEntry(env, r);
    if (found) {
      r = found.r;
      return await change(env, r, found.index, () => { touched = true; });
    }
    await putEntry(env.DB, r);
    await sendMessage(
      env, chatId,
      `⚠️ Không thấy dòng nào khớp khoản ${labelOf(entryOf(r))} trong Excel. Có thể dòng đã bị `
      + 'xoá hoặc vừa được sửa tay. Vừa sửa thì chờ khoảng 5 phút rồi bấm lại. Bot không đụng gì vào file.',
    );
    return 'Không tìm thấy dòng trong Excel.';
  } catch (err) {
    console.error('sua khoan that bai:', r.tableName, err);
    await putEntry(env.DB, r, {
      entryId: r.id, chatId, action: 'edit_failed', detail: { touched, error: String(err).slice(0, 500) },
    });
    await sendMessage(
      env, chatId,
      touched
        ? `⚠️ OneDrive báo lỗi giữa chừng khi sửa khoản ${labelOf(entryOf(r))}. Bạn mở Excel xem `
          + 'khoản này đã đổi chưa rồi hãy bấm lại.'
        : `⚠️ Chưa đọc được Excel nên chưa sửa khoản ${labelOf(entryOf(r))}. Bạn bấm lại sau ít `
          + 'phút. Vẫn lỗi thì gửi /reauth.',
    );
    return touched
      ? 'OneDrive báo lỗi giữa chừng. Bạn mở Excel xem khoản này đã đổi chưa rồi hãy bấm lại.' : 'Chưa sửa được.';
  }
}

/** Từ đây Excel đã đổi xong: lỗi phụ chỉ được log, không được báo là chưa sửa. */
const quietly = async (việc: string, job: Promise<unknown>): Promise<void> => {
  try { await job; } catch (err) { console.error(`đã sửa Excel, lỗi ${việc}:`, err); }
};

const undoneText = (e: ExactEntry) => `↩️ Đã hoàn tác: ${labelOf(e)} → ${CATEGORIES[e.category].label}`;

/** Khoản còn trong hàng đợi vừa đổi nội dung: lưu, rồi cho tin 📝 hiện nội dung mới. */
async function saveWaiting(
  env: Env, r: EntryRecord, it: Queued, e: ExactEntry, action: 'amount' | 'category' | 'reverted', detail: unknown,
): Promise<void> {
  Object.assign(it.entry, e);
  await changeQueued(env.DB, it, action, detail);
  await putEntry(env.DB, after(r, e));
  await editMessage(env, r.chatId, r.messageId, savedText(e), entryKeyboard(r.id));
}

export const undoEntry = (env: Env, chatId: number, id: string, waitMs = EDIT_WAIT_MS) =>
  changeEntry(env, chatId, id, async (r, it) => {
    await dropQueued(env.DB, it, 'undone', { where: 'queue' });
    await editMessage(env, chatId, r.messageId, undoneText(it.entry));
    return 'Đã hoàn tác.';
  }, async (env, r, index, touching) => {
    const e = entryOf(r);
    touching();
    await deleteRow(env, e.date.y, r.tableName, index);
    await quietly('cập nhật bảng khoản', recordChange(env.DB, r.id, { from: rowOf(e) }));
    await quietly('cập nhật /undo', moveLastWrite(env.DB, chatId, r, null));
    await quietly('ghi nhật ký', eventStatement(env.DB, {
      entryId: r.id, chatId, action: 'undone', detail: { where: 'excel', table: r.tableName },
    }).run());
    await quietly('sửa tin ✅', editMessage(env, chatId, r.messageId, undoneText(e)));
    return 'Đã hoàn tác.';
  }, waitMs);

const amountText = (e: ExactEntry, amount: number) =>
  `✏️ Đã sửa ${esc(e.description)}: ${formatVND(e.amount)} → ${formatVND(amount)}`;

/** Các ô khác nhau giữa hai bản, vd. "70.000đ → 50.000đ, Linh tinh → Ăn ngoài". */
function changesText(from: Version, to: Version): string {
  const parts = (v: Version) => [
    formatVND(v.amount), CATEGORIES[v.category].label, esc(v.description), dm(v.date),
    v.source ? DEFERRED_SOURCES[v.source].label : 'Trả ngay',
  ];
  const b = parts(to);
  return parts(from).flatMap((a, i) => (a === b[i] ? [] : [`${a} → ${b[i]}`])).join(', ');
}

/** Đổi nội dung ngay trên dòng của khoản trong Excel. Nhóm và tháng phải giữ nguyên. */
async function rewriteRow(
  env: Env, r: EntryRecord, index: number, touching: () => void, to: Version,
  log: Pick<EntryEvent, 'action' | 'detail'>, told: string,
): Promise<void> {
  const { chatId } = r;
  const old = entryOf(r);
  const e: ExactEntry = { ...old, ...to };
  const next = after(r, e);
  const values = buildRow(e);
  const [oldText, oldSerial] = buildRow(old);
  const moved = values[1] !== oldSerial;
  // Đọc TRƯỚC khi sửa rồi tự cộng phần chênh, cùng lý do với `performWrite`.
  const before = await readSheet(env, e.date.y, destinationOf(e).sheet);
  const { label, spend } = CATEGORIES[e.category];
  const totals = computeTotals(
    before, label, values[1], { amount: e.amount - old.amount, spend },
  );
  // Khoản sang ngày khác: tổng của ngày mới chưa hề có số tiền cũ.
  if (moved && spend) totals.today += old.amount;

  touching();
  if (moved || values[0] !== oldText) await updateRow(env, e.date.y, r.tableName, index, values);
  else await updateAmount(env, e.date.y, r.tableName, index, e.amount);
  await quietly('cập nhật bảng khoản', recordChange(env.DB, r.id, { from: rowOf(old), to: rowOf(e) }));
  await quietly('lưu khoản đã sửa', putEntry(env.DB, next, { entryId: r.id, chatId, ...log }));
  await quietly('cập nhật /undo', moveLastWrite(env.DB, chatId, r, next));
  await quietly('sửa tin ✅', editMessage(
    env, chatId, r.messageId, confirmationOf(e, totals), entryKeyboard(r.id),
  ));
  await quietly('báo đã sửa', sendMessage(env, chatId, told));
  if (moved) await tidyTable(env, chatId, e.date.y, r.tableName);
}

/** Chuyển khoản sang bảng của nhóm khác, cùng tháng; các ô khác có thể đổi cùng lúc. `false` = chưa chắc đã xoá được dòng cũ. */
async function moveToCategory(
  env: Env, r: EntryRecord, index: number, touching: () => void, to: Version,
  log: { action: EntryEvent['action']; detail: object }, told?: string,
): Promise<boolean> {
  const { chatId } = r;
  const old = entryOf(r);
  const e: ExactEntry = { ...old, ...to };
  const next = after(r, e);
  const values = buildRow(e);
  const { label, spend } = CATEGORIES[e.category];
  const before = await readSheet(env, e.date.y, destinationOf(e).sheet);
  const totals = computeTotals(before, label, values[1], { amount: e.amount, spend: false });
  // Dòng cũ rời khỏi hai tổng chi, dòng mới vào. Cùng là nhóm chi và cùng số tiền thì không đổi.
  const inflow = e.amount * Number(spend);
  const outflow = old.amount * Number(CATEGORIES[old.category].spend);
  totals.today += inflow - (buildRow(old)[1] === values[1] ? outflow : 0);
  totals.monthSpend += inflow - outflow;

  // Thêm trước, xoá sau: hỏng ở giữa thì khoản bị trùng (nhìn thấy, xoá được) chứ không mất.
  touching();
  const added = await appendRow(env, e.date.y, next.tableName, values);
  let removed = true;
  try {
    await deleteRow(env, e.date.y, r.tableName, index);
  } catch (err) {
    removed = false;
    console.error('chua xoa duoc dong cu:', r.tableName, err);
  }

  await quietly('cập nhật bảng khoản', recordChange(env.DB, r.id, { from: rowOf(old), to: rowOf(e) }));
  await quietly('ghi nhật ký', eventStatement(env.DB, {
    entryId: r.id, chatId, action: log.action, detail: { ...log.detail, oldRowRemoved: removed },
  }).run());
  await quietly('đổi định dạng ngày', fixDateFormat(env, e.date.y, next.tableName, added));
  await quietly('cập nhật /undo', moveLastWrite(env.DB, chatId, r, next));
  await quietly('sửa tin ✅', editMessage(env, chatId, r.messageId, confirmationOf(e, totals)));
  if (told) await quietly('báo đã sửa', sendMessage(env, chatId, told));
  if (!removed) {
    await quietly('cảnh báo dòng trùng', sendMessage(
      env, chatId,
      `⚠️ Đã thêm ${labelOf(e)} vào ${label} nhưng chưa chắc đã xoá được dòng cũ ở `
      + `${CATEGORIES[old.category].label}. Bạn mở Excel, còn dòng cũ thì xoá tay giúp.`,
    ));
  }
  // Nút hiện lại sau khi dọn xong, cùng lý do với `performWrite`.
  await tidyTable(env, chatId, e.date.y, next.tableName);
  await quietly('gắn lại nút', attachEntryButtons(env, next));
  return removed;
}

const changeAmount = (env: Env, chatId: number, id: string, amount: number) =>
  changeEntry(env, chatId, id, async (r, it) => {
    const old = entryOf(r);
    await saveWaiting(env, r, it, { ...old, amount }, 'amount', { from: old.amount, to: amount });
    await sendMessage(env, chatId, amountText(old, amount));
    return 'Đã sửa số tiền.';
  }, async (env, r, index, touching) => {
    const old = entryOf(r);
    await rewriteRow(env, r, index, touching, { ...old, amount },
      { action: 'amount', detail: { from: old.amount, to: amount } }, amountText(old, amount));
    return 'Đã sửa số tiền.';
  });

const changeCategory = (env: Env, chatId: number, id: string, to: CategoryKey) =>
  changeEntry(env, chatId, id, async (r, it) => {
    const old = entryOf(r);
    if (!canMoveTo(old, to)) {
      await putEntry(env.DB, r);
      return 'Không chuyển được sang nhóm này.';
    }
    await saveWaiting(env, r, it, { ...old, category: to }, 'category', { from: old.category, to });
    return `Đã chuyển sang ${CATEGORIES[to].label}.`;
  }, async (env, r, index, touching) => {
    const old = entryOf(r);
    if (!canMoveTo(old, to)) {
      await putEntry(env.DB, r);
      return 'Không chuyển được sang nhóm này.';
    }
    await moveToCategory(env, r, index, touching, { ...old, category: to },
      { action: 'category', detail: { from: old.category, to } });
    return `Đã chuyển sang ${CATEGORIES[to].label}.`;
  });

/** Đưa khoản về một bản trước đó của chính nó (bấm trên trang web). `ok: false` = chưa đổi, `text` nói vì sao. */
export async function revertEntry(
  env: Env, chatId: number, id: string, to: Version,
): Promise<{ ok: boolean; text: string }> {
  let ok = false;
  const plan = (r: EntryRecord) => {
    const old = entryOf(r);
    const from = versionOf(old);
    return {
      old, log: { action: 'reverted' as const, detail: { from, to } },
      told: `⏪ ${esc(old.description)} quay lại bản trước: ${changesText(from, to)}`,
      done: sameVersion(from, to),
    };
  };
  const already = async (r: EntryRecord) => {
    await putEntry(env.DB, r);
    ok = true;
    return 'Khoản đang đúng bản này rồi.';
  };
  const text = await changeEntry(env, chatId, id, async (r, it) => {
    const { old, log, told, done } = plan(r);
    if (done) return already(r);
    await saveWaiting(env, r, it, { ...old, ...to }, log.action, log.detail);
    ok = true;
    await quietly('báo đã sửa', sendMessage(env, chatId, told));
    return 'Đã quay lại bản này.';
  }, async (env, r, index, touching) => {
    const { old, log, told, done } = plan(r);
    if (done) return already(r);
    let clean = true;
    if (old.category === to.category) await rewriteRow(env, r, index, touching, to, log, told);
    else clean = await moveToCategory(env, r, index, touching, to, log, told);
    ok = true;
    return clean ? 'Đã quay lại bản này.'
      : 'Đã quay lại bản này, nhưng chưa chắc đã xoá được dòng cũ. Bạn mở Excel, còn dòng cũ thì xoá tay giúp.';
  }, WEB_WAIT_MS);
  return { ok, text };
}

/** Nút dưới tin ✅. `data` có dạng `e:<id>:<việc>[:<giá trị>]`. */
export async function handleEntryButton(
  env: Env, cbId: string, chatId: number, data: string, pressedMessageId?: number,
): Promise<void> {
  const [, id = '', action, value = ''] = data.split(':');

  if (action === 'undo') {
    await answerCallback(env, cbId, await undoEntry(env, chatId, id));
    return;
  }
  if (action === 'cat' && isCategory(value)) {
    await answerCallback(env, cbId, await changeCategory(env, chatId, id, value));
    return;
  }
  if (action === 'set' && Number(value) > 0) {
    // Nút này nằm dưới câu hỏi "ý bạn là?", chọn xong thì gỡ đi.
    if (pressedMessageId !== undefined) await editButtons(env, chatId, pressedMessageId);
    await answerCallback(env, cbId, await changeAmount(env, chatId, id, Number(value)));
    return;
  }

  const r = await getEntry(env.DB, chatId, id);
  if (!r) {
    await answerCallback(env, cbId, GONE);
    return;
  }
  const e = entryOf(r);
  if (action === 'cats') {
    await editButtons(env, chatId, r.messageId, categoryKeyboard(id, e));
  } else if (action === 'back') {
    await editButtons(env, chatId, r.messageId, entryKeyboard(id));
  } else if (action === 'amount') {
    await awaitAmount(env.DB, chatId, id);
    await sendMessage(
      env, chatId, `✏️ Số tiền mới cho ${labelOf(e)}? Ví dụ: 45k`,
      { force_reply: true, input_field_placeholder: '45k' },
    );
  }
  await answerCallback(env, cbId);
}

/**
 * Tin không có lệnh ngay sau khi bấm "Sửa tiền". Trả về `false` khi không có khoản nào
 * đang chờ số tiền, để tin đi tiếp luồng thường.
 */
export async function handleNewAmount(env: Env, chatId: number, text: string): Promise<boolean> {
  const id = await awaitedEntryId(env.DB, chatId);
  if (!id) return false;

  // "45 k", "45 000" cũng là một số tiền.
  const amount = parseAmount(text.replace(/\s+/g, ''));
  if (!amount) {
    await sendMessage(
      env, chatId, '⚠️ Không đọc được số tiền. Nhắn lại số mới, ví dụ 45k, hoặc ghi khoản khác bằng lệnh.',
    );
    return true;
  }

  await stopAwaitingAmount(env.DB, chatId);
  if (amount.kind === 'ambiguous') {
    await sendMessage(env, chatId, `❓ "${esc(text)}" — ý bạn là?`, {
      inline_keyboard: [[amount.low, amount.high].map((n) => (
        { text: formatVND(n), callback_data: `e:${id}:set:${n}` }
      ))],
    });
    return true;
  }
  const outcome = await changeAmount(env, chatId, id, amount.amount);
  if (outcome === BUSY) await awaitAmount(env.DB, chatId, id);
  if (outcome === GONE || outcome === BUSY) await sendMessage(env, chatId, `⚠️ ${outcome}`);
  return true;
}
