import { afterEach, describe, expect, it, vi } from 'vitest';
import { handleOAuthCallback } from '../src/handlers/oauthCallback';
import type { Env } from '../src/env';

const PENDING_TABLE = 'pending_auth';
const TOKEN_TABLE = 'ms_token';
const CALLBACK_URL = 'https://worker.example.workers.dev/oauth/callback';

interface Call { sql: string; args: unknown[] }
interface Pending { codeVerifier: string; state: string; expiresAt: number; chatId?: number | null }

function fakeDb(pending: Pending | null, storedChain: string | null = null) {
  const calls: Call[] = [];
  const row = (sql: string) => {
    if (sql.includes(PENDING_TABLE)) {
      return pending
        ? { code_verifier: pending.codeVerifier, state: pending.state, expires_at: pending.expiresAt, chat_id: pending.chatId ?? null }
        : null;
    }
    if (sql.includes(TOKEN_TABLE) && storedChain) {
      return { refresh_token: storedChain, access_token: null, expires_at: 0 };
    }
    return null;
  };
  const db = {
    prepare: (sql: string) => ({
      bind: (...args: unknown[]) => {
        calls.push({ sql, args });
        return { run: async () => ({ meta: { changes: 1 } }), first: async () => row(sql) };
      },
      run: async () => {
        calls.push({ sql, args: [] });
        return { meta: { changes: 1 } };
      },
      first: async () => row(sql),
    }),
  };
  return { db: db as unknown as D1Database, calls };
}

const clearedPending = (calls: Call[]) =>
  calls.some((c) => c.sql.startsWith('DELETE') && c.sql.includes(PENDING_TABLE));

const tokenWrite = (calls: Call[]) =>
  calls.find((c) => c.sql.includes(TOKEN_TABLE) && !c.sql.startsWith('SELECT'));

function fakeEnv(db: D1Database): Env {
  return {
    DB: db,
    MS_CLIENT_ID: 'CID',
    DRIVE_ITEM_ID: 'X',
    TELEGRAM_BOT_TOKEN: 'BOT',
    TELEGRAM_SECRET: 'X',
    ALLOWED_CHAT_ID: '1',
  };
}

/** chat_id của từng tin gửi đi, song song với `sent`. */
let sentTo: unknown[] = [];

/** authCode = phản hồi cho grant_type=authorization_code, probe = cho grant_type=refresh_token. */
function stubNetwork(authCode?: unknown, probe?: unknown) {
  const sent: string[] = [];
  sentTo = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    if (url.includes('api.telegram.org')) {
      const body = JSON.parse(init.body as string);
      sent.push(body.text);
      sentTo.push(body.chat_id);
      return new Response('{}', { headers: { 'content-type': 'application/json' } });
    }
    const grant = new URLSearchParams(init.body as string).get('grant_type');
    const body = grant === 'refresh_token' ? probe : authCode;
    return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
  }));
  return sent;
}

afterEach(() => vi.unstubAllGlobals());

const PENDING = { codeVerifier: 'VERIFIER123', state: 'STATE123', expiresAt: Date.now() + 600_000 };

describe('handleOAuthCallback — hàng rào state', () => {
  it('thiếu state → 400, không đụng gì tới Telegram hay kho token', async () => {
    const { db, calls } = fakeDb(PENDING);
    const sent = stubNetwork();

    const res = await handleOAuthCallback(fakeEnv(db), new URL(`${CALLBACK_URL}?code=abc`));

    expect(res.status).toBe(400);
    expect(sent).toHaveLength(0);
    expect(clearedPending(calls)).toBe(false);
  });

  it('không có pending_auth (chưa từng /reauth) → 400, im lặng', async () => {
    const { db } = fakeDb(null);
    const sent = stubNetwork();

    const res = await handleOAuthCallback(
      fakeEnv(db), new URL(`${CALLBACK_URL}?code=abc&state=BAT_KY`),
    );

    expect(res.status).toBe(400);
    expect(sent).toHaveLength(0);
  });

  it('state không khớp pending → 400, im lặng — không tin dữ liệu chưa xác thực', async () => {
    const { db, calls } = fakeDb(PENDING);
    const sent = stubNetwork();

    const res = await handleOAuthCallback(
      fakeEnv(db), new URL(`${CALLBACK_URL}?code=abc&state=SAI`),
    );

    expect(res.status).toBe(400);
    expect(sent).toHaveLength(0);
    expect(clearedPending(calls)).toBe(false);
  });
});

describe('handleOAuthCallback — state khớp, dùng một lần', () => {
  it('xoá pending_auth ngay sau khi state khớp, kể cả khi bước sau hỏng', async () => {
    const { db, calls } = fakeDb(PENDING);
    stubNetwork({ error: 'invalid_grant', error_description: 'AADSTS_GIA' });

    await handleOAuthCallback(fakeEnv(db), new URL(`${CALLBACK_URL}?code=abc&state=STATE123`));

    expect(clearedPending(calls)).toBe(true);
  });

  it('pending đã hết hạn → báo qua Telegram, không đổi code', async () => {
    const expired = { ...PENDING, expiresAt: Date.now() - 1000 };
    const { db } = fakeDb(expired);
    const sent = stubNetwork();

    const res = await handleOAuthCallback(
      fakeEnv(db), new URL(`${CALLBACK_URL}?code=abc&state=STATE123`),
    );

    expect(res.status).toBe(400);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('hết hạn');
  });

  it('Microsoft trả ?error= (từ chối đăng nhập) → báo nguyên văn qua Telegram', async () => {
    const { db } = fakeDb(PENDING);
    const sent = stubNetwork();

    const res = await handleOAuthCallback(
      fakeEnv(db),
      new URL(`${CALLBACK_URL}?state=STATE123&error=access_denied&error_description=AADSTS_TU_CHOI`),
    );

    expect(res.status).toBe(400);
    expect(sent[0]).toContain('AADSTS_TU_CHOI');
  });

  it('thiếu code dù state khớp → báo qua Telegram', async () => {
    const { db } = fakeDb(PENDING);
    const sent = stubNetwork();

    const res = await handleOAuthCallback(fakeEnv(db), new URL(`${CALLBACK_URL}?state=STATE123`));

    expect(res.status).toBe(400);
    expect(sent[0]).toContain('Thiếu code');
  });

  it('đổi code lấy token thất bại → báo nguyên văn lỗi Microsoft, không ghi kho', async () => {
    const { db, calls } = fakeDb(PENDING);
    const sent = stubNetwork({
      error: 'invalid_grant', error_description: 'AADSTS70008: mã hết hạn',
    });

    const res = await handleOAuthCallback(
      fakeEnv(db), new URL(`${CALLBACK_URL}?code=abc&state=STATE123`),
    );

    expect(res.status).toBe(400);
    expect(sent[0]).toContain('AADSTS70008');
    expect(tokenWrite(calls)).toBeUndefined();
  });

  it('code đổi được nhưng không có refresh_token → báo qua Telegram, không ghi kho', async () => {
    const { db, calls } = fakeDb(PENDING);
    const sent = stubNetwork({ access_token: 'AT_CUT', expires_in: 3600 });

    await handleOAuthCallback(fakeEnv(db), new URL(`${CALLBACK_URL}?code=abc&state=STATE123`));

    expect(tokenWrite(calls)).toBeUndefined();
    expect(sent[0]).toContain('refresh token');
  });

  it('code đổi được, chuỗi mới đổi thử thành công → ghi kho và báo thành công', async () => {
    const { db, calls } = fakeDb(PENDING);
    const sent = stubNetwork(
      { access_token: 'AT_1', refresh_token: 'RT_1', expires_in: 3600 },
      { access_token: 'AT_2', refresh_token: 'RT_2', expires_in: 3600 },
    );

    const res = await handleOAuthCallback(
      fakeEnv(db), new URL(`${CALLBACK_URL}?code=abc&state=STATE123`),
    );

    expect(res.status).toBe(200);
    const write = tokenWrite(calls);
    // adoptChainIfUsable đổi thử lại (probe) trước khi ghi — chuỗi cất đi là RT_2, không phải RT_1.
    expect(write?.args).toContain('RT_2');
    expect(sent[0]).toContain('Bot ghi được rồi');
  });

  it('code đổi được nhưng chuỗi mới không đổi thử được → không ghi kho', async () => {
    const { db, calls } = fakeDb(PENDING);
    const sent = stubNetwork(
      { access_token: 'AT_1', refresh_token: 'RT_1', expires_in: 3600 },
      { error: 'invalid_grant', error_description: 'AADSTS70000' },
    );

    await handleOAuthCallback(fakeEnv(db), new URL(`${CALLBACK_URL}?code=abc&state=STATE123`));

    expect(tokenWrite(calls)).toBeUndefined();
    expect(sent[0]).toContain('AADSTS70000');
  });
});

describe('handleOAuthCallback — nhiều tài khoản được phép', () => {
  it('tin báo về id đầu tiên trong ALLOWED_CHAT_ID', async () => {
    const { db } = fakeDb({ ...PENDING, expiresAt: Date.now() - 1000 });
    const chatIds: unknown[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      chatIds.push(JSON.parse(init.body as string).chat_id);
      return new Response('{}', { headers: { 'content-type': 'application/json' } });
    }));

    await handleOAuthCallback(
      { ...fakeEnv(db), ALLOWED_CHAT_ID: '111, 222' },
      new URL(`${CALLBACK_URL}?code=abc&state=STATE123`),
    );

    expect(chatIds).toEqual([111]);
  });
});

describe('handleOAuthCallback — tin báo về đúng tài khoản gõ /reauth', () => {
  const env = (db: D1Database): Env => ({ ...fakeEnv(db), ALLOWED_CHAT_ID: '1,2' });
  const GOOD = `${CALLBACK_URL}?code=abc&state=STATE123`;

  it.each([
    ['hết hạn', { expiresAt: Date.now() - 1000 }, GOOD, undefined],
    ['Microsoft từ chối', {}, `${CALLBACK_URL}?error=access_denied&state=STATE123`, undefined],
    ['thiếu code', {}, `${CALLBACK_URL}?state=STATE123`, undefined],
    ['đổi code thất bại', {}, GOOD, { error: 'invalid_grant' }],
    ['không có refresh token', {}, GOOD, { access_token: 'AT' }],
  ])('%s → tin tới chat đã lưu trong pending', async (_n, over, url, authCode) => {
    const { db } = fakeDb({ ...PENDING, ...over, chatId: 2 });
    stubNetwork(authCode);

    await handleOAuthCallback(env(db), new URL(url));

    expect(sentTo).toEqual([2]);
  });

  it('thành công (chuỗi dùng được) → tin tới chat đã lưu', async () => {
    const { db } = fakeDb({ ...PENDING, chatId: 2 }, 'RT_CU');
    stubNetwork({ refresh_token: 'RT_MOI' }, { access_token: 'AT', refresh_token: 'RT_KE', expires_in: 3600 });

    await handleOAuthCallback(env(db), new URL(GOOD));

    expect(sentTo).toEqual([2]);
  });

  it('pending cũ không có chat id → tin tới id đầu tiên trong danh sách', async () => {
    const { db } = fakeDb({ ...PENDING, expiresAt: Date.now() - 1000 });
    stubNetwork();

    await handleOAuthCallback(env(db), new URL(GOOD));

    expect(sentTo).toEqual([1]);
  });
});
