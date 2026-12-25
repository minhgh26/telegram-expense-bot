import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../src/env';
import worker from '../src/index';
import { toExcelSerial } from '../src/parse/date';

/** Tin `/nam ...` đi vào → bot trả lời gì. Graph và D1 đều giả. */
type Item = [description: string, day: number | null, amount: number];
const REST = ['Phương tiện di chuyển', 'Chi tiêu bắt buộc', 'Linh tinh', 'Chi tiêu khác'];

function sheetOf(y: number, m: number, food: Item[], eatOut: Item[], income = 0): unknown[][] {
  const sum = (items: Item[]) => items.reduce((s, i) => s + i[2], 0);
  const table = (label: string, items: Item[]) => [
    [label, '', ''], ['Mô tả chi tiêu', 'Ngày', 'số tiền'],
    ...items.map(([t, d, a]) => [t, d === null ? '' : toExcelSerial({ y, m, d }), a]),
    ['', '', ''], ['Tổng cộng', '', sum(items)],
  ];
  const left = [
    ...table('Ăn uống sinh hoạt', food), ...table('Ăn ngoài', eatOut),
    ...REST.flatMap((g) => table(g, [])),
  ];
  const right = [
    ['Phân loại', 'Số tiền'], ['Ăn uống sinh hoạt', sum(food)], ['Ăn ngoài', sum(eatOut)],
    ...REST.map((g) => [g, 0]),
    ['Đầu tư', 1_000], ['Tổng chi', sum(food) + sum(eatOut)], ['Thu nhập', income],
  ];
  return left.map((l, i) => [...l, ...Array(9).fill(''), ...(right[i] ?? ['', ''])]);
}

type Sheets = Record<string, unknown[][] | number>;

/** T1–T12: tiền gạo 100k mỗi tháng; ăn ngoài m×10k; T8 thêm tủ lạnh 5tr; T12 có một dòng thiếu ngày. */
const YEAR: Sheets = Object.fromEntries(Array.from({ length: 12 }, (_, i) => {
  const m = i + 1;
  const food: Item[] = [['gạo', 5, 100_000]];
  if (m === 8) food.push(['[hsbc] tủ <lạnh>', 9, 5_000_000]);
  if (m === 12) food.push(['quà', null, 700_000]);
  return [`FILE26 Tháng ${m}`, sheetOf(2026, m, food, [['lẩu', 20, m * 10_000]], 2_000_000)];
}));

async function ask(text: string, sheets: Sheets, auth: 'ok' | 'expired' | 'dead' = 'ok') {
  const read: string[] = [];
  const sent: string[] = [];
  let exchanges = 0;
  let expiresAt = Date.now() + (auth === 'ok' ? 3_600_000 : -1);
  const stmt = () => ({
    bind: () => stmt(),
    run: async () => { expiresAt = Date.now() + 3_600_000; return { meta: { changes: 1 } }; },
    first: async () => ({ refresh_token: 'R', access_token: 'A', expires_at: expiresAt }),
    all: async () => ({ results: [] }),
  });
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    if (url.includes('api.telegram.org')) {
      sent.push(JSON.parse(init.body as string).text);
      return Response.json({});
    }
    if (url.includes('login.microsoftonline.com')) {
      exchanges += 1;
      return auth === 'dead'
        ? Response.json({ error: 'invalid_grant' }, { status: 400 })
        : Response.json({ access_token: 'A2', refresh_token: 'R2', expires_in: 3600 });
    }
    const [, file, sheet] = /items\/(\w+)\/.*worksheets\('([^']+)'\)/.exec(url)!;
    const key = `${file} ${decodeURIComponent(sheet!)}`;
    read.push(key);
    const values = sheets[key] ?? 404;
    if (typeof values === 'number') return new Response('lỗi', { status: values });
    return Response.json({ address: `S!A1:N${values.length}`, values });
  }));
  const env = {
    DB: { prepare: stmt } as unknown as D1Database,
    MS_CLIENT_ID: 'C', TELEGRAM_BOT_TOKEN: 'B', TELEGRAM_SECRET: 'S', ALLOWED_CHAT_ID: '1',
    DRIVE_ITEM_ID: 'FILE26', DRIVE_ITEM_ID_2027: 'FILE27',
  } as Env;
  await worker.fetch(new Request('https://w.example/', {
    method: 'POST',
    headers: { 'x-telegram-bot-api-secret-token': 'S' },
    body: JSON.stringify({ message: { chat: { id: 1 }, from: { id: 1 }, text, date: 0 } }),
  }), env);
  expect(sent).toHaveLength(1);
  return { reply: sent[0]!, read, exchanges };
}

const at = (y: number, m: number, d: number) => vi.setSystemTime(Date.UTC(y, m - 1, d, 5));
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); at(2026, 12, 25); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('/nam', () => {
  it('năm nay, tháng 12 chưa hết: đủ các phần, T12 không vào trung bình và phép so', async () => {
    const { reply, read } = await ask('/nam', YEAR);
    expect(read).toHaveLength(12);
    expect(reply).toBe([
      '<b>Tổng kết năm 2026</b> (đến 25/12)',
      '<b>Tổng chi: 7.680.000đ</b>',
      'Thu nhập: 24.000.000đ',
      // (7.680k − T12 920k) / 11
      'Trung bình mỗi tháng đã trọn: 614.545đ',
      '',
      '<b>Theo nhóm</b>',
      '<pre>Ăn uống sinh hoạt      6.900.000đ',
      'Ăn ngoài                 780.000đ',
      'Phương tiện di chuyển          0đ',
      'Chi tiêu bắt buộc              0đ',
      'Linh tinh                      0đ',
      'Chi tiêu khác                  0đ',
      'Đầu tư                    12.000đ</pre>',
      '',
      '<b>Tháng chi nhiều nhất</b>',
      'Tháng 8: 5.180.000đ',
      '',
      '<b>Nhóm tăng mạnh nhất</b>',
      'Ăn uống sinh hoạt: trung bình 100.000đ → 1.100.000đ mỗi tháng (+1000%)',
      '(T7–T11 so với T1–T5, không tính T12 vì chưa hết tháng)',
      '',
      '<b>Các khoản lớn nhất</b>',
      '<pre>09/08 tủ &lt;lạnh&gt;     5.000.000đ',
      'T12 quà               700.000đ',
      '20/12 lẩu             120.000đ',
      '20/11 lẩu             110.000đ',
      '05/01 gạo (12 lần)    100.000đ</pre>',
    ].join('\n'));
  });

  it.each(['/nam 2026', '/nam 26', '/nam@tccn_bot 2026'])(
    'sang 2027, %s → trọn 12 tháng của file 2026', async (text) => {
      at(2027, 1, 3);
      const { reply, read } = await ask(text, YEAR);
      expect(read).toHaveLength(12);
      expect(reply).toMatch(/^<b>Tổng kết năm 2026<\/b>\n/);
      expect(reply).toContain('Trung bình mỗi tháng đã trọn: 640.000đ');
      expect(reply).toContain('(T7–T12 so với T1–T6)');
    });

  it('tháng chưa hết vẫn có thể là tháng chi nhiều nhất, có ghi chú', async () => {
    const { reply } = await ask('/nam', {
      ...YEAR, 'FILE26 Tháng 12': sheetOf(2026, 12, [['xe', 2, 9_000_000]], []),
    });
    expect(reply).toContain('Tháng 12: 9.000.000đ (chưa hết tháng)');
  });

  it('các tháng trống trước khi dùng file không kéo trung bình xuống', async () => {
    at(2026, 5, 2);
    const { reply, read } = await ask('/nam', {
      'FILE26 Tháng 1': sheetOf(2026, 1, [], []), 'FILE26 Tháng 2': sheetOf(2026, 2, [], []),
      'FILE26 Tháng 3': sheetOf(2026, 3, [['cơm', 1, 300_000]], []),
      'FILE26 Tháng 4': sheetOf(2026, 4, [['cơm', 1, 100_000]], []),
      'FILE26 Tháng 5': sheetOf(2026, 5, [], []),
    });
    expect(read).toHaveLength(5);
    expect(reply).toContain('Trung bình mỗi tháng đã trọn: 200.000đ');
    expect(reply).toContain('Không nhóm nào tăng.\n(T4 so với T3, không tính T5');
  });

  it('đầu tháng 1, file còn trống → không lỗi, nói rõ chưa có gì', async () => {
    at(2027, 1, 1);
    const { reply } = await ask('/nam', { 'FILE27 Tháng 1': sheetOf(2027, 1, [], []) });
    expect(reply).toContain('Chưa có khoản chi nào.');
    expect(reply).toContain('cần ít nhất hai tháng đã trọn');
    expect(reply).not.toContain('NaN');
  });
});

describe('/nam — lỗi', () => {
  it('một tháng không đọc được → nói rõ tổng chưa gồm tháng đó, không so nhóm', async () => {
    const { reply } = await ask('/nam', { ...YEAR, 'FILE26 Tháng 3': 503 });
    expect(reply).toContain('Chưa đọc được T3, các số dưới đây CHƯA gồm');
    expect(reply).toContain('<b>Tổng chi: 7.550.000đ</b>');
    expect(reply).toContain('Chưa so được vì còn tháng chưa đọc được.');
  });

  it('không đọc được tháng nào → báo, không trả bảng toàn số 0', async () => {
    const { reply } = await ask('/nam', {});
    expect(reply).toBe('⚠️ Chưa đọc được file Excel năm 2026. Bạn thử lại sau ít phút.');
  });

  it('cộng từng khoản lệch dòng Tổng chi → cảnh báo đúng tháng', async () => {
    const broken = structuredClone(YEAR['FILE26 Tháng 6']) as unknown[][];
    broken[2]![2] = 1;
    const { reply } = await ask('/nam', { ...YEAR, 'FILE26 Tháng 6': broken });
    expect(reply).toContain('⚠️ T6: cộng từng khoản không khớp');
  });

  it('access token hết hạn → chỉ đổi refresh token một lần', async () => {
    const { reply, exchanges } = await ask('/nam', YEAR, 'expired');
    expect(exchanges).toBe(1);
    expect(reply).toContain('Tổng chi: 7.680.000đ');
  });

  it('chuỗi token chết → chỉ đường /reauth, không thử tiếp 11 tháng còn lại', async () => {
    const { reply, exchanges } = await ask('/nam', YEAR, 'dead');
    expect(reply).toContain('/reauth');
    expect(exchanges).toBe(1);
  });

  it.each([
    ['/nam 2025', 'chưa có file Excel cho năm 2025'], ['/nam 2027', 'Năm 2027 chưa bắt đầu'],
    ['/nam abc', '/nam 2026'],
  ])('%s → %s, không đọc file', async (text, expected) => {
    const { reply, read } = await ask(text, YEAR);
    expect(reply).toContain(expected);
    expect(read).toEqual([]);
  });
});
