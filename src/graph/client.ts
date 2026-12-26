import { clearAccessToken } from '../db';
import type { Env } from '../env';
import { AuthExpiredError, getAccessToken } from './auth';

const BASE = 'https://graph.microsoft.com/v1.0';
/** Chỉ đặt cho lệnh chạy trong lúc giữ khoá Excel: treo lâu hơn thì khoá hết hạn. */
const TIMEOUT_MS = 25_000;
const WORKBOOK = /^(\/me\/drive\/items\/[^/]+\/workbook)\//;

export class GraphError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

/**
 * Phiên Excel của file này, mở ở lệnh đầu tiên. Không mở được thì `null`: các lệnh vẫn chạy
 * không cần phiên như trước, chỉ chậm hơn.
 */
async function sessionOf(env: Env, book: string): Promise<string | null> {
  const known = env.EXCEL_SESSIONS!.get(book);
  if (known !== undefined) return known;
  env.EXCEL_SESSIONS!.set(book, null);
  try {
    const r = await graphFetch(env, `${book}/createSession`, {
      method: 'POST', body: JSON.stringify({ persistChanges: true }),
    }) as { id?: unknown } | null;
    if (typeof r?.id === 'string') env.EXCEL_SESSIONS!.set(book, r.id);
  } catch (err) {
    if (err instanceof AuthExpiredError) throw err;
    console.error('khong mo duoc phien Excel:', err);
  }
  return env.EXCEL_SESSIONS!.get(book)!;
}

export async function graphFetch(
  env: Env, path: string, init: RequestInit = {},
): Promise<unknown> {
  const book = env.EXCEL_SESSIONS ? WORKBOOK.exec(path)?.[1] : undefined;
  let session = book ? await sessionOf(env, book) : null;
  const call = async (token: string) =>
    fetch(`${BASE}${path}`, {
      ...init,
      ...(book ? { signal: AbortSignal.timeout(TIMEOUT_MS) } : {}),
      headers: {
        'content-type': 'application/json',
        ...(init.headers as Record<string, string> | undefined),
        ...(session ? { 'workbook-session-id': session } : {}),
        authorization: `Bearer ${token}`,
      },
    });

  let res = await call(await getAccessToken(env));

  // 401 → access token chết sớm hơn dự kiến. Xoá cache, lấy lại, thử đúng một lần.
  if (res.status === 401) {
    await clearAccessToken(env.DB);
    res = await call(await getAccessToken(env));
  }

  let error = res.ok ? '' : await res.text();
  // Phiên chết giữa chừng: Graph từ chối trước khi làm gì, nên gọi lại không cần phiên là an toàn.
  if (!res.ok && session && /invalidSession/i.test(error)) {
    env.EXCEL_SESSIONS!.set(book!, session = null);
    res = await call(await getAccessToken(env));
    error = res.ok ? '' : await res.text();
  }

  if (!res.ok) throw new GraphError(`${res.status} ${error}`.slice(0, 400), res.status);
  return res.status === 204 ? null : await res.json();
}
