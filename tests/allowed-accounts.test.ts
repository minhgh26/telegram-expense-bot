import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/index';
import type { Env } from '../src/env';

const SECRET = 'SECRET';

interface Query { sql: string; args: unknown[] }

/**
 * last_write chỉ có dòng của chat 111; pending_amount có một khoản chờ mới (id PEND0001).
 * SELECT ... chat_id = ? chỉ trả dòng của đúng chat; thiếu điều kiện chat_id thì trả dòng
 * bất kỳ — như D1 thật, để câu truy vấn bỏ quên chat_id làm test đỏ.
 */
function fakeDb() {
  const queries: Query[] = [];
  const lastWriteRow = { sheet: 's', table_name: 't', row_index: 1, values_json: '["x","",1]' };
  const pendingRow = {
    id: 'PEND0001', chat_id: 222, created_at: Date.now(),
    payload_json: JSON.stringify({
      category: 'food', description: 'cafe', date: { y: 2026, m: 8, d: 10 },
      source: null, low: 5000, high: 5000000,
    }),
  };
  const select = (sql: string, args: unknown[]) => {
    if (sql.includes('pending_amount')) return args[0] === 'PEND0001' ? pendingRow : null;
    if (sql.includes('last_write')) {
      return sql.includes('chat_id = ?') && args[0] !== 111 ? null : lastWriteRow;
    }
    return null;
  };
  const db = {
    prepare: (sql: string) => ({
      first: async () => { queries.push({ sql, args: [] }); return null; },
      bind: (...args: unknown[]) => {
        queries.push({ sql, args });
        return {
          run: async () => ({ meta: { changes: 1 } }),
          first: async () => select(sql, args),
        };
      },
    }),
  } as unknown as D1Database;
  return { db, queries };
}

function envWith(allowed: string | undefined, db: D1Database = fakeDb().db): Env {
  return {
    DB: db, MS_CLIENT_ID: 'CID', DRIVE_ITEM_ID: 'X',
    TELEGRAM_BOT_TOKEN: 'BOT', TELEGRAM_SECRET: SECRET, ALLOWED_CHAT_ID: allowed as string,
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

const callback = (id: number, data = 'a:khongco:lo') => ({
  callback_query: { id: 'CB', from: { id }, data, message: { chat: { id } } },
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

  it('/undo chỉ chạm khoản ghi của chính tài khoản đó', async () => {
    stubNetwork();
    const { db, queries } = fakeDb();
    const lastWriteOf = (chat: number) =>
      queries.filter((q) => / last_write/.test(q.sql) && !q.sql.includes('outbox') && q.args[0] === chat);

    // Đối chứng: 111 có khoản ghi → /undo của 111 lấy đúng dòng đó, rồi trả lại vì mạng giả
    // không đọc được bảng.
    await post(envWith('111,222', db), message(111, '/undo'));
    expect(lastWriteOf(111).map((q) => q.sql.split(' ')[0])).toEqual(['SELECT', 'DELETE', 'INSERT']);

    // 222 không có khoản ghi nào: nhận "không còn gì", không xoá gì của ai.
    const calls = stubNetwork();
    queries.length = 0;
    await post(envWith('111,222', db), message(222, '/undo'));

    expect(calls).toHaveLength(1);
    expect(calls[0]?.body).toMatchObject({ chat_id: 222, text: 'Không còn gì để hoàn tác.' });
    expect(queries.some((q) => q.sql.startsWith('DELETE FROM last_write'))).toBe(false);
    expect(lastWriteOf(111)).toHaveLength(0);
  });

  it('callback chọn số tiền của tài khoản thứ hai đi qua khoản chờ thật, không phải nhánh hết hạn', async () => {
    const calls = stubNetwork();
    const { db, queries } = fakeDb();

    const res = await post(envWith('111,222', db), callback(222, 'a:PEND0001:lo'));

    expect(res.status).toBe(200);
    // Khoản chờ bị lấy ra và xoá; nút được trả lời không kèm câu "Đã hết hạn".
    expect(queries.some((q) => q.sql.startsWith('DELETE') && q.sql.includes('pending_amount'))).toBe(true);
    const answer = calls.find((c) => c.url.includes('answerCallbackQuery'));
    expect(answer).toBeDefined();
    expect(answer?.body.text).toBeUndefined();
  });

  it('ALLOWED_CHAT_ID chưa đặt → không ai được vào, vẫn 200, không lời gọi nào', async () => {
    const calls = stubNetwork();

    const res = await post(envWith(undefined), message(222, '/undo'));

    expect(res.status).toBe(200);
    expect(calls).toHaveLength(0);
  });

  it('ALLOWED_CHAT_ID chưa đặt → /oauth/callback trả 400, không ném, không đụng pending, không gọi ra ngoài', async () => {
    const calls = stubNetwork();
    const { db, queries } = fakeDb();

    const res = await worker.fetch(
      new Request('https://w.example.workers.dev/oauth/callback?code=c&state=s'),
      envWith(undefined, db),
    );

    expect(res.status).toBe(400);
    expect(calls).toHaveLength(0);
    expect(queries).toHaveLength(0);
  });
});
