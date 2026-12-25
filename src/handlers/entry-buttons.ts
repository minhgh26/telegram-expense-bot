import { CATEGORIES, type CategoryKey } from '../config';
import { type EntryRecord, putEntry, stopAwaitingAmount } from '../db';
import type { Env } from '../env';
import { DEFERRED_ALLOWED } from '../parse/message';
import { editButtons } from '../telegram/api';
import type { ExactEntry } from './write';

const button = (text: string, id: string, action: string) =>
  ({ text, callback_data: `e:${id}:${action}` });

export const entryKeyboard = (id: string) => ({
  inline_keyboard: [[
    button('↩️ Hoàn tác', id, 'undo'),
    button('🏷 Đổi nhóm', id, 'cats'),
    button('✏️ Sửa tiền', id, 'amount'),
  ]],
});

/** Nhóm mà khoản được phép chuyển sang: khoản trả sau chỉ nằm ở các nhóm chi. */
export const canMoveTo = (e: ExactEntry, to: CategoryKey): boolean =>
  to !== e.category && (e.source === null || DEFERRED_ALLOWED.has(to));

export function categoryKeyboard(id: string, e: ExactEntry) {
  const choices = (Object.keys(CATEGORIES) as CategoryKey[])
    .filter((c) => canMoveTo(e, c))
    .map((c) => button(CATEGORIES[c].label, id, `cat:${c}`));
  const rows = [];
  for (let i = 0; i < choices.length; i += 2) rows.push(choices.slice(i, i + 2));
  return { inline_keyboard: [...rows, [button('← Quay lại', id, 'back')]] };
}

/** Lưu khoản rồi mới hiện nút, để không có nút nào trỏ vào khoản chưa lưu. */
export async function attachEntryButtons(env: Env, r: EntryRecord): Promise<void> {
  await putEntry(env.DB, r);
  // Đã ghi khoản mới thì thôi chờ số tiền của lần bấm "Sửa tiền" trước đó.
  await stopAwaitingAmount(env.DB, r.chatId);
  await editButtons(env, r.chatId, r.messageId, entryKeyboard(r.id));
}
