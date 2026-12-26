import type { Env } from '../env';

/** Đọc được cả chữ lẫn ảnh, có trong gói Workers Free. 1 triệu token vào = 9.091 neuron, ra = 27.273. */
const MODEL = '@cf/google/gemma-4-26b-a4b-it';
/** Dự phòng khi đọc ảnh, cũng của Cloudflare. 1 triệu token vào = 31.876 neuron, ra = 50.488. */
export const BACKUP_VISION_MODEL = '@cf/mistralai/mistral-small-3.1-24b-instruct';
const TIMEOUT_MS = 30_000;
const TIMED_OUT = 'AI quá thời gian chờ';
const FREE_TIER_USED_UP = /3036|free allocation/i;

export type Part = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };

const answerText = (result: unknown): string => {
  const r = result as {
    response?: unknown; choices?: { message?: { content?: unknown } }[];
  } | null;
  return String(r?.choices?.[0]?.message?.content ?? r?.response ?? '');
};

/** Hỏi AI của Cloudflare một câu. Ném nếu thiếu binding, quá giờ, hoặc hết lượt miễn phí. */
export async function askAi(
  env: Env, instructions: string, question: string | Part[], maxTokens: number,
  model: typeof MODEL | typeof BACKUP_VISION_MODEL = MODEL,
): Promise<string> {
  if (!env.AI) throw new Error('thiếu binding AI');
  const messages = [
    { role: 'system' as const, content: instructions },
    { role: 'user' as const, content: question },
  ];
  const result = await Promise.race([
    model === MODEL
      ? env.AI.run(model, {
        messages, max_completion_tokens: maxTokens, temperature: 0, chat_template_kwargs: { enable_thinking: false },
      })
      : env.AI.run(model, { messages, max_tokens: maxTokens, temperature: 0 }),
    new Promise<never>((_, reject) => {
      setTimeout(() => reject(new Error(TIMED_OUT)), TIMEOUT_MS);
    }),
  ]);
  return answerText(result);
}

export const isFreeTierUsedUp = (err: unknown): boolean =>
  FREE_TIER_USED_UP.test(err instanceof Error ? err.message : String(err));

/** Lý do hỏng nói được với người dùng: quá giờ, hoặc mã lỗi của Cloudflare. Không kèm nguyên văn lỗi. */
export function failureReason(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  if (message === TIMED_OUT) return 'quá giờ';
  const code = /^(?:\w*error: )?(?:error code: )?([3-9]\d{3})\b/i.exec(message)?.[1];
  return code ? `lỗi ${code}` : 'lỗi lạ';
}
