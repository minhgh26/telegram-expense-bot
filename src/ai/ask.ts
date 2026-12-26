import type { Env } from '../env';

/** Đọc được cả chữ lẫn ảnh, có trong gói Workers Free. 1 triệu token vào = 9.091 neuron, ra = 27.273. */
const MODEL = '@cf/google/gemma-4-26b-a4b-it';
const TIMEOUT_MS = 30_000;
const FREE_TIER_USED_UP = /3036|free allocation/i;

type Part = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };

const answerText = (result: unknown): string => {
  const r = result as {
    response?: unknown; choices?: { message?: { content?: unknown } }[];
  } | null;
  return String(r?.choices?.[0]?.message?.content ?? r?.response ?? '');
};

/** Hỏi AI của Cloudflare một câu. Ném nếu thiếu binding, quá giờ, hoặc hết lượt miễn phí. */
export async function askAi(
  env: Env, instructions: string, question: string | Part[], maxTokens: number,
): Promise<string> {
  if (!env.AI) throw new Error('thiếu binding AI');
  const result = await Promise.race([
    env.AI.run(MODEL, {
      messages: [
        { role: 'system', content: instructions },
        { role: 'user', content: question },
      ],
      max_completion_tokens: maxTokens,
      temperature: 0,
      chat_template_kwargs: { enable_thinking: false },
    }),
    new Promise<never>((_, reject) => {
      setTimeout(() => reject(new Error('AI quá thời gian chờ')), TIMEOUT_MS);
    }),
  ]);
  return answerText(result);
}

export const isFreeTierUsedUp = (err: unknown): boolean =>
  FREE_TIER_USED_UP.test(err instanceof Error ? err.message : String(err));
