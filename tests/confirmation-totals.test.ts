import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/index';
import type { Env } from '../src/env';
import { toExcelSerial } from '../src/parse/date';

/**
 * Tin ✅ của một khoản phải chứa khoản vừa ghi, kể cả khi OneDrive trả về sheet
 * CHƯA có khoản đó. Seam: một update Telegram vào `worker.fetch`, `fetch` toàn cục bị
 * chặn; mọi lệnh đọc `usedRange` luôn trả đúng bản sheet trước khi ghi.
 */
const SECRET = 'SECRET';
const CHAT = 111;
const NOW = Date.UTC(2026, 7, 10, 5, 0); // 12:00 ngày 10/08/2026 giờ VN
const TODAY = toExcelSerial({ y: 2026, m: 8, d: 10 });
const YESTERDAY = TODAY - 1;

const row = (cells: Record<number, unknown>): unknown[] =>
  Array.from({ length: 15 }, (_, i) => cells[i] ?? '');

/** Tháng 8 như OneDrive trả về ngay sau khi ghi: chưa có khoản vừa ghi. */
const AUG = {
  address: 'Tháng 8!A1:O9',
  values: [
    row({ 0: 'Mô tả chi tiêu', 1: 'Ngày', 2: 'số tiền', 12: 'Ăn uống sinh hoạt', 13: 1_250_000 }),
    row({ 0: 'cơm', 1: TODAY, 2: 130_000, 12: 'Tổng chi', 13: 8_400_000 }),
    row({ 4: 'cafe', 5: TODAY, 6: 50_000, 12: 'Thu nhập', 13: 20_000_000 }),
    row({ 0: 'bún', 1: YESTERDAY, 2: 100_000, 8: 'lương', 9: TODAY, 10: 20_000_000 }),
  ],
};

const JUL = {
  address: 'Tháng 7!A1:O3',
  values: [
    row({ 0: 'Mô tả chi tiêu', 1: 'Ngày', 2: 'số tiền', 12: 'Ăn uống sinh hoạt', 13: 700_000 }),
    row({ 0: 'bún', 1: toExcelSerial({ y: 2026, m: 7, d: 28 }), 2: 60_000, 12: 'Tổng chi', 13: 6_000_000 }),
  ],
};

const SHEETS: Record<string, unknown> = { 'Tháng 8': AUG, 'Tháng 7': JUL };

interface Sent { url: string; method: string; body: Record<string, any> }
interface Query { sql: string; args: unknown[] }

interface FakeDbOpts {
  pending?: { id: string; payload: unknown };
  outbox?: { id: number; payload: unknown }[];
  /** Câu lệnh chứa chuỗi này ném lỗi khi chạy (D1 hỏng đúng câu đó). */
  failSql?: string;
}

/** D1 giả: đủ cho token còn hạn, khoản chờ nút, hàng đợi ghi lại, và dòng ghi gần nhất cho /undo. Mọi câu lệnh được ghi lại. */
function fakeDb(opts: FakeDbOpts = {}) {
  const queries: Query[] = [];
  let lastWrite: Record<string, unknown> | null = null;
  const first = (sql: string, args: unknown[]) => {
    if (sql.includes('ms_token')) {
      return { refresh_token: 'R', access_token: 'AT', expires_at: NOW + 3_600_000 };
    }
    if (sql.includes('pending_amount') && opts.pending && args[0] === opts.pending.id) {
      return {
        id: opts.pending.id, chat_id: CHAT, created_at: NOW,
        payload_json: JSON.stringify(opts.pending.payload),
      };
    }
    if (sql.includes('FROM last_write')) return lastWrite;
    return null;
  };
  // Cột `last_write` ghi theo đúng thứ tự bind của setLastWrite: chat, sheet, table, row, values, created.
  const remember = (sql: string, args: unknown[]) => {
    if (sql.includes('INTO last_write')) {
      lastWrite = {
        sheet: args[1], table_name: args[2], row_index: args[3], values_json: args[4],
      };
    }
    if (sql.includes('DELETE FROM last_write')) lastWrite = null;
  };
  // Lỗi D1 ném ở lúc chạy (run), và chỉ khi câu đó được chạy thành công mới nhớ trạng thái.
  const exec = (sql: string, args: unknown[]) => {
    if (opts.failSql && sql.includes(opts.failSql)) throw new Error('D1 boom');
    remember(sql, args);
    return { meta: { changes: 1 } };
  };
  const outboxRows = () => (opts.outbox ?? []).map((o) => ({
    id: o.id, chat_id: CHAT, payload_json: JSON.stringify(o.payload), attempts: 0,
  }));
  const db = {
    prepare: (sql: string) => ({
      first: async () => { queries.push({ sql, args: [] }); return first(sql, []); },
      run: async () => { queries.push({ sql, args: [] }); return { meta: { changes: 1 } }; },
      all: async () => ({ results: outboxRows() }),
      bind: (...args: unknown[]) => {
        queries.push({ sql, args });
        return {
          first: async () => first(sql, args),
          run: async () => exec(sql, args),
          all: async () => ({ results: outboxRows() }),
        };
      },
    }),
  } as unknown as D1Database;
  return { db, queries };
}

function envWith(db: D1Database): Env {
  return {
    DB: db, MS_CLIENT_ID: 'CID', DRIVE_ITEM_ID: 'X',
    TELEGRAM_BOT_TOKEN: 'BOT', TELEGRAM_SECRET: SECRET, ALLOWED_CHAT_ID: String(CHAT),
  };
}

/** Chặn `fetch`: ghi lại mọi lời gọi; `usedRange` luôn trả bản sheet cũ, hoặc 500 nếu `readFails`; mọi PATCH 500 nếu `patchFails`; mọi rows/add 500 nếu `addFails` (đọc lúc gọi, nên bật được sau khi stub). */
function stubNetwork(
  opts: { readFails?: boolean; patchFails?: boolean; addFails?: boolean; tableRows?: unknown[][] } = {},
): Sent[] {
  const sent: Sent[] = [];
  const json = (v: unknown, status = 200) =>
    new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(init.body as string) : {};
    sent.push({ url, method, body });
    if (url.startsWith('https://api.telegram.org/')) return json({ ok: true });
    if (method === 'PATCH' && opts.patchFails) return json({ error: { message: 'boom' } }, 500);
    if (url.includes('/usedRange(')) {
      if (opts.readFails) return json({ error: { message: 'boom' } }, 500);
      const name = decodeURIComponent(/worksheets\('([^']+)'\)/.exec(url)![1]!);
      return SHEETS[name] ? json(SHEETS[name]) : json({}, 404);
    }
    if (url.includes('/rows/add')) return opts.addFails ? json({ error: { message: 'boom' } }, 500) : json({ index: 7 });
    if (url.includes('/dataBodyRange')) return json({ values: opts.tableRows ?? [] });
    if (url.includes("/range(address='")) return json({ address: 'Note!A1:Z50', values: [] });
    return json({});
  }));
  return sent;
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

const message = (text: string) => ({
  message: { chat: { id: CHAT }, from: { id: CHAT }, text, date: 0 },
});

/** Ba dòng của khối <pre> trong tin ✅: [nhãn, số tiền]. */
function figures(text: string): [string, string][] {
  const pre = /<pre>([\s\S]*)<\/pre>/.exec(text)![1]!;
  return pre.split('\n').map((line) => {
    const m = /^(.*\S)\s+(\S+đ)$/.exec(line.trim())!;
    return [m[1]!, m[2]!];
  });
}

const sentTexts = (sent: Sent[]) =>
  sent.filter((s) => s.url.endsWith('/sendMessage')).map((s) => String(s.body.text));

const confirmationOf = (sent: Sent[]) => {
  const ok = sentTexts(sent).find((t) => t.startsWith('✅'));
  if (!ok) throw new Error(`không có tin ✅; đã gửi: ${sentTexts(sent).join(' | ')}`);
  return ok;
};

const writtenRows = (sent: Sent[]) =>
  sent.filter((s) => s.url.includes('/rows/add') && s.body.values?.[0]?.[2] != null);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('tin ✅ của khoản chi gồm khoản vừa ghi', () => {
  it('/food phở 50k hôm nay: cả ba dòng cộng 50.000đ, kể cả khi sheet chưa có khoản đó', async () => {
    const sent = stubNetwork();
    await post(envWith(fakeDb().db), message('/food phở 50k'));

    expect(figures(confirmationOf(sent))).toEqual([
      ['Ăn uống sinh hoạt (T8)', '1.300.000đ'],
      ['Hôm nay', '230.000đ'],
      ['Tổng chi T8', '8.450.000đ'],
    ]);
  });

  it('ghi xong vẫn dọn bảng và ghi đúng một dòng vào Excel', async () => {
    const sent = stubNetwork();
    await post(envWith(fakeDb().db), message('/food phở 50k'));

    expect(writtenRows(sent)).toHaveLength(1);
    expect(sent.some((s) => s.url.includes('/sort/apply'))).toBe(true);
  });

  it('ghi lùi ngày: dòng 2 là Ngày dd/mm của hôm qua và đã gồm 50.000đ', async () => {
    const sent = stubNetwork();
    await post(envWith(fakeDb().db), message('/food hqua phở 50k'));

    expect(figures(confirmationOf(sent))).toEqual([
      ['Ăn uống sinh hoạt (T8)', '1.300.000đ'],
      ['Ngày 09/08', '150.000đ'],
      ['Tổng chi T8', '8.450.000đ'],
    ]);
  });

  it('ghi lùi sang tháng trước: dòng 1 và dòng 3 là tổng tháng 7, đã gồm khoản vừa ghi', async () => {
    const sent = stubNetwork();
    await post(envWith(fakeDb().db), message('/food 28/7 phở 50k'));

    expect(figures(confirmationOf(sent))).toEqual([
      ['Ăn uống sinh hoạt (T7)', '750.000đ'],
      ['Ngày 28/07', '110.000đ'],
      ['Tổng chi T7', '6.050.000đ'],
    ]);
  });

  it('nhóm chưa có trong bảng M:O: dòng 1 bằng đúng số tiền vừa ghi', async () => {
    const sent = stubNetwork();
    await post(envWith(fakeDb().db), message('/other_expense quà 50k'));

    expect(figures(confirmationOf(sent))[0]).toEqual(['Chi tiêu khác (T8)', '50.000đ']);
  });

  it('nguồn trả sau tính như khoản không có nguồn', async () => {
    const sent = stubNetwork();
    await post(envWith(fakeDb().db), message('/food phở 50k spl'));

    expect(figures(confirmationOf(sent))).toEqual([
      ['Ăn uống sinh hoạt (T8)', '1.300.000đ'],
      ['Hôm nay', '230.000đ'],
      ['Tổng chi T8', '8.450.000đ'],
    ]);
  });
});

describe('/income, /invest, /saving giữ tin ✅ như trước', () => {
  it('/income lương 20tr: cả ba dòng là số trước khi ghi', async () => {
    const sent = stubNetwork();
    await post(envWith(fakeDb().db), message('/income lương 20tr'));

    expect(figures(confirmationOf(sent))).toEqual([
      ['Thu nhập (T8)', '20.000.000đ'],
      ['Hôm nay', '180.000đ'],
      ['Tổng chi T8', '8.400.000đ'],
    ]);
  });

  it.each([
    ['/invest quỹ 1tr', 'Đầu tư (T8)'],
    ['/saving tiết kiệm 1tr', 'Tiết kiệm (T8)'],
  ])('%s: dòng 1 là số trước khi ghi, không cộng 1.000.000đ', async (text, label) => {
    const sent = stubNetwork();
    await post(envWith(fakeDb().db), message(text));

    expect(figures(confirmationOf(sent))).toEqual([
      [label, '0đ'],
      ['Hôm nay', '180.000đ'],
      ['Tổng chi T8', '8.400.000đ'],
    ]);
  });
});

describe('ba đường ghi cho cùng kết quả', () => {
  it('số tiền mơ hồ: chọn nút thấp cho cùng tin ✅ như gõ số đầy đủ', async () => {
    const pending = {
      id: 'PEND0001',
      payload: {
        category: 'food', description: 'phở', date: { y: 2026, m: 8, d: 10 },
        source: null, low: 5000, high: 5_000_000,
      },
    };
    const sent = stubNetwork();
    const env = envWith(fakeDb({ pending }).db);

    await post(env, message('/food phở 5000'));
    await post(env, {
      callback_query: {
        id: 'CB', from: { id: CHAT }, data: 'a:PEND0001:lo',
        message: { chat: { id: CHAT } },
      },
    });

    expect(figures(confirmationOf(sent))).toEqual([
      ['Ăn uống sinh hoạt (T8)', '1.255.000đ'],
      ['Hôm nay', '185.000đ'],
      ['Tổng chi T8', '8.405.000đ'],
    ]);
  });

  it('hàng đợi ghi lại: ghi bù cho tin ✅ gồm khoản đó và ghi đúng một dòng', async () => {
    const sent = stubNetwork();
    const outbox = [{
      id: 1,
      payload: {
        category: 'food', description: 'phở', date: { y: 2026, m: 8, d: 10 },
        source: null, amount: 50_000,
      },
    }];
    const env = envWith(fakeDb({ outbox }).db);

    await worker.scheduled({} as ScheduledController, env);

    expect(writtenRows(sent)).toHaveLength(1);
    expect(figures(confirmationOf(sent))).toEqual([
      ['Ăn uống sinh hoạt (T8)', '1.300.000đ'],
      ['Hôm nay', '230.000đ'],
      ['Tổng chi T8', '8.450.000đ'],
    ]);
  });
});

describe('OneDrive lỗi ở bước đọc trước khi ghi', () => {
  it('không có dòng nào vào Excel, khoản vào hàng đợi ghi lại', async () => {
    const sent = stubNetwork({ readFails: true });
    const fake = fakeDb();

    await post(envWith(fake.db), message('/food phở 50k'));

    expect(writtenRows(sent)).toHaveLength(0);
    expect(fake.queries.some((q) => q.sql.includes('INTO outbox'))).toBe(true);
    expect(sentTexts(sent).some((t) => t.startsWith('⏳'))).toBe(true);
  });

  it('đường chọn số tiền mơ hồ: không có dòng nào vào Excel, khoản vào hàng đợi ghi lại', async () => {
    const pending = {
      id: 'PEND0002',
      payload: {
        category: 'food', description: 'phở', date: { y: 2026, m: 8, d: 10 },
        source: null, low: 5000, high: 5_000_000,
      },
    };
    const sent = stubNetwork({ readFails: true });
    const fake = fakeDb({ pending });

    await post(envWith(fake.db), {
      callback_query: {
        id: 'CB', from: { id: CHAT }, data: 'a:PEND0002:lo',
        message: { chat: { id: CHAT } },
      },
    });

    expect(writtenRows(sent)).toHaveLength(0);
    expect(fake.queries.some((q) => q.sql.includes('INTO outbox'))).toBe(true);
    expect(sentTexts(sent).some((t) => t.startsWith('⏳'))).toBe(true);
  });
});

describe('khoản đã vào Excel rồi thì lỗi sau đó không được ghi lại', () => {
  it('gõ đủ số tiền, PATCH định dạng ngày 500: một dòng vào Excel, không vào hàng đợi', async () => {
    const sent = stubNetwork({ patchFails: true });
    const fake = fakeDb();

    await post(envWith(fake.db), message('/food phở 50k'));

    expect(writtenRows(sent)).toHaveLength(1);
    expect(fake.queries.some((q) => q.sql.includes('INTO outbox'))).toBe(false);
    expect(sentTexts(sent).some((t) => t.startsWith('⏳'))).toBe(false);
    expect(sentTexts(sent).some((t) => t.startsWith('✅'))).toBe(true);
  });

  it('chọn số tiền mơ hồ, PATCH định dạng ngày 500: một dòng vào Excel, không vào hàng đợi', async () => {
    const pending = {
      id: 'PEND0003',
      payload: {
        category: 'food', description: 'phở', date: { y: 2026, m: 8, d: 10 },
        source: null, low: 5000, high: 5_000_000,
      },
    };
    const sent = stubNetwork({ patchFails: true });
    const fake = fakeDb({ pending });

    await post(envWith(fake.db), {
      callback_query: {
        id: 'CB', from: { id: CHAT }, data: 'a:PEND0003:lo',
        message: { chat: { id: CHAT } },
      },
    });

    expect(writtenRows(sent)).toHaveLength(1);
    expect(fake.queries.some((q) => q.sql.includes('INTO outbox'))).toBe(false);
    expect(sentTexts(sent).some((t) => t.startsWith('⏳'))).toBe(false);
    expect(sentTexts(sent).some((t) => t.startsWith('✅'))).toBe(true);
  });
});

describe('/undo sau khi ghi', () => {
  it('xoá đúng dòng vừa ghi như trước', async () => {
    // Bảng food_8 sau khi ghi: bảy dòng có sẵn (đã sắp theo ngày) rồi dòng phở ở chỉ số 7.
    const tableRows = [
      ...Array.from({ length: 7 }, (_, i) => ['cũ', TODAY - 10 + i, 10_000]),
      ['phở', TODAY, 50_000],
    ];
    const sent = stubNetwork({ tableRows });
    const fake = fakeDb();
    const env = envWith(fake.db);

    await post(env, message('/food phở 50k'));
    await post(env, message('/undo'));

    const deleted = sent.filter((s) => s.method === 'DELETE');
    expect(deleted).toHaveLength(1);
    expect(deleted[0]!.url).toContain('tables/food_8');
    expect(deleted[0]!.url).toContain('rows/itemAt(index=7)');
  });

  it('khoản B ghi xong nhưng lưu dòng cho /undo lỗi: /undo không xoá khoản A, báo không còn gì', async () => {
    // Sau khi ghi B, sheet có cả A và B. Nếu last_write vẫn trỏ A, /undo sẽ xoá nhầm A.
    const tableRows = [
      ...Array.from({ length: 7 }, (_, i) => ['cũ', TODAY - 10 + i, 10_000]),
      ['phở', TODAY, 50_000],
      ['cafe', TODAY, 30_000],
    ];
    const sent = stubNetwork({ tableRows });
    const opts: FakeDbOpts = {};
    const fake = fakeDb(opts);
    const env = envWith(fake.db);

    await post(env, message('/food phở 50k'));
    // Chỉ hỏng lượt ghi lại của khoản B, sau khi A đã ghi được.
    opts.failSql = 'INTO last_write';
    sent.length = 0;
    await post(env, message('/food cafe 30k'));
    await post(env, message('/undo'));

    expect(sent.filter((s) => s.method === 'DELETE')).toHaveLength(0);
    expect(sentTexts(sent)).toContain('Không còn gì để hoàn tác.');
  });

  it('cron thử ghi lại khoản Q lỗi ở rows/add: /undo vẫn hoàn tác đúng khoản B đã ghi trước đó', async () => {
    // B ghi xong ở chỉ số 7; Q nằm trong hàng đợi. Cron đọc được sheet nhưng rows/add cho Q lỗi.
    const tableRows = [
      ...Array.from({ length: 7 }, (_, i) => ['cũ', TODAY - 10 + i, 10_000]),
      ['phở', TODAY, 50_000],
    ];
    const netOpts = { tableRows, addFails: false };
    const sent = stubNetwork(netOpts);
    const outbox = [{
      id: 1,
      payload: {
        category: 'food', description: 'cafe', date: { y: 2026, m: 8, d: 10 },
        source: null, amount: 30_000,
      },
    }];
    const env = envWith(fakeDb({ outbox }).db);

    await post(env, message('/food phở 50k'));
    netOpts.addFails = true;
    await worker.scheduled({} as ScheduledController, env);
    await post(env, message('/undo'));

    const deleted = sent.filter((s) => s.method === 'DELETE');
    expect(deleted).toHaveLength(1);
    expect(deleted[0]!.url).toContain('tables/food_8');
    expect(deleted[0]!.url).toContain('rows/itemAt(index=7)');
    expect(sentTexts(sent)).toContain('↩️ Đã hoàn tác: phở · 50.000đ');
  });

  it('xoá last_write của chat lỗi trước khi ghi: không có dòng nào vào Excel, khoản vào hàng đợi ghi lại', async () => {
    const sent = stubNetwork();
    const fake = fakeDb({ failSql: 'DELETE FROM last_write' });

    await post(envWith(fake.db), message('/food phở 50k'));

    expect(writtenRows(sent)).toHaveLength(0);
    expect(fake.queries.some((q) => q.sql.includes('INTO outbox'))).toBe(true);
    expect(sentTexts(sent).some((t) => t.startsWith('⏳'))).toBe(true);
  });
});
