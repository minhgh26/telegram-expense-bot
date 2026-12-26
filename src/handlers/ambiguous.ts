import { putPending, takePending } from '../db';
import type { Env } from '../env';
import { decodeStoredEntry, type ParsedEntry } from '../parse/message';
import { answerCallback, sendMessage } from '../telegram/api';
import { formatVND } from '../telegram/format';
import { type ExactEntry, acceptMessage } from './write';

/**
 * `callback_data` của Telegram tối đa 64 byte — không nhét được cả khoản chi.
 * Lưu khoản chờ vào D1, callback chỉ mang id ngắn.
 */
export async function askAmount(
  env: Env, chatId: number, entry: ParsedEntry,
  low: number, high: number,
): Promise<void> {
  const id = crypto.randomUUID().slice(0, 8);
  await putPending(env.DB, {
    id, chatId, payloadJson: JSON.stringify({ ...entry, low, high }),
  });

  await sendMessage(
    env, chatId,
    `❓ "${entry.description} ${low}" — ý bạn là?`,
    {
      inline_keyboard: [[
        { text: formatVND(low), callback_data: `a:${id}:lo` },
        { text: formatVND(high), callback_data: `a:${id}:hi` },
      ]],
    },
  );
}

export async function resolveAmount(
  env: Env, cbId: string, chatId: number, data: string,
): Promise<void> {
  const [, id, which] = data.split(':');
  if (!id || !which) return;

  const pending = await takePending(env.DB, id);
  if (!pending) {
    await answerCallback(env, cbId, 'Đã hết hạn, gõ lại giúp mình.');
    return;
  }

  const p = decodeStoredEntry<ParsedEntry & { low: number; high: number }>(pending.payloadJson);
  const exact: ExactEntry = {
    category: p.category, description: p.description, date: p.date,
    source: p.source, unexpanded: p.unexpanded,
    amount: which === 'hi' ? p.high : p.low,
  };

  await answerCallback(env, cbId);
  await acceptMessage(env, chatId, exact);
}
