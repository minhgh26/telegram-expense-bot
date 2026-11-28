import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/index';
import type { Env } from '../src/env';

const SECRET = 'SECRET';

/** last_write chỉ có dòng của chat 111 — chat khác SELECT ra rỗng, như D1 thật. */
function fakeDb() {
  const lastWriteRow = { sheet: 's', table_name: 't', row_index: 1, values_json: '["x","",1]' };
  return {
    prepare: (sql: string) => ({
      bind: (...args: unknown[]) => ({
        run: async () => ({ meta: { changes: 1 } }),
        first: async () => (sql.includes('last_write') && args[0] === 111 ? lastWriteRow : null),
      }),
    }),
  } as unknown as D1Database;
}

function envWith(allowed: string): Env {
  return {
    DB: fakeDb(), MS_CLIENT_ID: 'CID', DRIVE_ITEM_ID: 'X',
    TELEGRAM_BOT_TOKEN: 'BOT', TELEGRAM_SECRET: SECRET, ALLOWED_CHAT_ID: allowed,
  };
}

/** Ghi lại mọi lời gọi ra ngoài (Telegram, Graph…): { url, body }. */
function stubNetwork() {
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, body: init?.body ? JSON.parse(init.body as string) : {} });
    return new Response('{}', { headers: { 'content-type': 'application/json' } });
  }));
  return calls;
}

const post = (env: Env, update: unknown) =>
  worker.fetch(
    new Request('https://w.example.workers.dev/', {
      method: 'POST',
      headers: { 'x-telegram-bot-api-secret-token': SECRET },
      body: JSON.stringify(update),
    }),
    env,
  );

const message = (id: number, text: string) => ({
  message: { chat: { id }, from: { id }, text, date: 0 },
});

const callback = (id: number) => ({
  callback_query: { id: 'CB', from: { id }, data: 'a:khongco:lo', message: { chat: { id } } },
});

afterEach(() => vi.unstubAllGlobals());

describe('ALLOWED_CHAT_ID nhiều tài khoản', () => {
  it('tài khoản thứ hai trong danh sách được xử lý, bot trả lời tới chat đó', async () => {
    const calls = stubNetwork();

    const res = await post(envWith('111,222'), message(222, '/undo'));

    expect(res.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.body).toMatchObject({ chat_id: 222, text: 'Không còn gì để hoàn tác.' });
  });

  it('callback từ tài khoản thứ hai được xử lý', async () => {
    const calls = stubNetwork();

    await post(envWith('111,222'), callback(222));

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toContain('answerCallbackQuery');
  });

  it('message từ tài khoản ngoài danh sách → 200, không có lời gọi nào', async () => {
    const calls = stubNetwork();

    const res = await post(envWith('111,222'), message(333, '/undo'));

    expect(res.status).toBe(200);
    expect(calls).toHaveLength(0);
  });

  it('callback từ tài khoản ngoài danh sách → 200, không có lời gọi nào', async () => {
    const calls = stubNetwork();

    const res = await post(envWith('111,222'), callback(333));

    expect(res.status).toBe(200);
    expect(calls).toHaveLength(0);
  });

  it('một id duy nhất chạy như cũ', async () => {
    const calls = stubNetwork();

    await post(envWith('222'), message(222, '/undo'));
    await post(envWith('222'), message(111, '/undo'));

    expect(calls).toHaveLength(1);
    expect(calls[0]?.body).toMatchObject({ chat_id: 222 });
  });

  it('khoảng trắng và dấu phẩy thừa vẫn chạy', async () => {
    const calls = stubNetwork();

    await post(envWith('111, 222,'), message(222, '/undo'));

    expect(calls[0]?.body).toMatchObject({ chat_id: 222, text: 'Không còn gì để hoàn tác.' });
  });

  it('danh sách rỗng hoặc chỉ toàn dấu phẩy không cho ai vào', async () => {
    const calls = stubNetwork();

    await post(envWith(' , '), message(222, '/undo'));

    expect(calls).toHaveLength(0);
  });

  it('/undo của tài khoản thứ hai không đụng khoản ghi của tài khoản thứ nhất', async () => {
    const calls = stubNetwork();

    await post(envWith('111,222'), message(222, '/undo'));

    // Có khoản ghi của 111 trong D1, nhưng 222 chỉ nhận "không còn gì" — không gọi Graph.
    expect(calls.map((c) => c.url).some((u) => u.includes('graph.microsoft.com'))).toBe(false);
    expect(calls[0]?.body.text).toBe('Không còn gì để hoàn tác.');
  });
});
