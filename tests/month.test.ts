import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../src/env';
import worker from '../src/index';
import { toExcelSerial } from '../src/parse/date';
import { parseMonthQuery } from '../src/parse/month';

/** Tin `/thang ...` đi vào → sheet nào được đọc, bot trả lời gì. Graph và D1 đều giả. */
type Item = [description: string, day: number | null, amount: number];
interface Month {
  food?: Item[]; eatOut?: Item[]; income?: number;
  /** Tên nhóm Ăn ngoài trên sheet: ô tiêu đề bảng, và ô nhãn trong bảng tổng hợp (`=` ô tiêu đề) */
  eatOutTitle?: string; eatOutLabel?: unknown;
}

const OTHER_GROUPS = ['Linh tinh', 'Chi tiêu bắt buộc', 'Chi tiêu khác', 'Phương tiện di chuyển'];

/** Dựng sheet đúng bố cục thật: hai bảng nhóm xếp chồng ở A:C, bảng tổng hợp ở M:N. */
function sheetOf(y: number, m: number, {
  food = [], eatOut = [], income = 0, eatOutTitle = 'Ăn ngoài', eatOutLabel = eatOutTitle,
}: Month) {
  const sum = (items: Item[]) => items.reduce((s, i) => s + i[2], 0);
  const table = (label: string, items: Item[]) => [
    [label, '', ''], ['Mô tả chi tiêu', 'Ngày', 'số tiền'],
    ...items.map(([t, d, a]) => [t, d === null ? '' : toExcelSerial({ y, m, d }), a]),
    ['', '', ''], ['    Tổng cộng      ', '', sum(items)],
  ];
  const left = [
    ...table('Ăn uống sinh hoạt', food), ...table(eatOutTitle, eatOut),
    ...OTHER_GROUPS.flatMap((g) => table(g, [])),
  ];
  const right = [
    ['Phân loại', 'Số tiền'], ['Ăn uống sinh hoạt', sum(food)], [eatOutLabel, sum(eatOut)],
    ...OTHER_GROUPS.map((g) => [g, 0]),
    ['Đầu tư', 500_000], ['Tổng chi', sum(food) + sum(eatOut)], ['Thu nhập', income],
  ];
  return left.map((l, i) => [...l, ...Array(9).fill(''), ...(right[i] ?? ['', ''])]);
}

async function ask(
  text: string, sheets: Record<string, unknown[][] | number>, tokenExpired = false,
): Promise<{ reply: string; read: string[]; exchanges: number }> {
  const read: string[] = [];
  let exchanges = 0;
  let expiresAt = Date.now() + (tokenExpired ? -1 : 3_600_000);
  const sent: string[] = [];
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
      return Response.json({ access_token: 'A2', refresh_token: 'R2', expires_in: 3600 });
    }
    const [, file, sheet] = /items\/(\w+)\/.*worksheets\('([^']+)'\)/.exec(url)!;
    const key = `${file} ${decodeURIComponent(sheet!)}`;
    read.push(key);
    const values = sheets[key];
    if (typeof values === 'number') return new Response('lỗi', { status: values });
    return Response.json({ address: `S!A1:N${values?.length}`, values });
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
  return { reply: sent[0]!, read: read.sort(), exchanges };
}

const T10 = sheetOf(2026, 10, { food: [['cơm', 5, 100_000]], eatOut: [['phở', 30, 300_000]] });
const T11 = sheetOf(2026, 11, {
  food: [['cơm', 5, 150_000], ['[hsbc] siêu thị', 20, 200_000]],
  eatOut: [['[zlp] lẩu', 28, 100_000], ['[hsbc] trà sữa', null, 50_000]],
  income: 9_000_000,
});
const T12 = sheetOf(2026, 12, { food: [['cơm', 3, 80_000]], eatOut: [['bún', 24, 40_000]] });
const SHEETS = { 'FILE26 Tháng 10': T10, 'FILE26 Tháng 11': T11, 'FILE26 Tháng 12': T12 };

const at = (y: number, m: number, d: number) => vi.setSystemTime(Date.UTC(y, m - 1, d, 5));
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); at(2026, 12, 24); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('/thang 11 — tháng đã qua', () => {
  it('trả lời đủ tổng nhóm, tổng theo thẻ/ví và so trọn tháng với tháng 10', async () => {
    const { reply, read } = await ask('/thang 11', SHEETS);
    expect(read).toEqual(['FILE26 Tháng 10', 'FILE26 Tháng 11']);
    expect(reply).toBe([
      '<b>Tháng 11</b>',
      '<pre>Ăn uống sinh hoạt      350.000đ',
      'Ăn ngoài               150.000đ',
      'Linh tinh                    0đ',
      'Chi tiêu bắt buộc            0đ',
      'Chi tiêu khác                0đ',
      'Phương tiện di chuyển        0đ',
      'Đầu tư                 500.000đ</pre>',
      '<b>Tổng chi: 500.000đ</b>',
      'Thu nhập: 9.000.000đ',
      '',
      '<b>Theo thẻ và ví</b>',
      '<pre>Thẻ HSBC            250.000đ',
      'Ví trả sau ZaloPay  100.000đ',
      'Trả ngay            150.000đ</pre>',
      '',
      '<b>So với tháng 10</b>',
      'Tổng chi tăng 100.000đ (+25%): 400.000đ → 500.000đ',
      '<pre>Ăn uống sinh hoạt  +250.000đ',
      'Ăn ngoài           -150.000đ</pre>',
    ].join('\n'));
  });

  it('/thang@bot 11 10 cho cùng kết quả', async () =>
    expect((await ask('/thang@tccn_bot 11 10', SHEETS)).reply)
      .toBe((await ask('/thang 11', SHEETS)).reply));

  it('không có khoản thẻ/ví nào → nói rõ', async () => {
    const { reply } = await ask('/thang 10 12', SHEETS);
    expect(reply).toContain('Không có khoản nào trả bằng thẻ hoặc ví trả sau.');
  });
});

describe('/thang — tháng này chưa hết', () => {
  it('chỉ so đến hết hôm nay ở cả hai tháng, và báo khoản thiếu ngày bị bỏ ra', async () => {
    const { reply } = await ask('/thang', SHEETS);
    expect(reply).toContain('<b>Tháng 12</b>');
    // Tháng 11 đến ngày 24: 150k + 200k; bỏ lẩu ngày 28 và trà sữa thiếu ngày.
    expect(reply).toContain('<b>So với tháng 11, tính đến hết ngày 24</b>');
    expect(reply).toContain('Tổng chi giảm 230.000đ (-66%): 350.000đ → 120.000đ');
    expect(reply).toMatch(/Ăn uống sinh hoạt\s+-270\.000đ\nĂn ngoài\s+\+40\.000đ/);
    expect(reply).toContain('Không tính 50.000đ của các khoản thiếu ngày.');
  });

  it('tháng kia ngắn hơn: 31/3 so với trọn tháng 2', async () => {
    at(2026, 3, 31);
    const { reply } = await ask('/thang', {
      'FILE26 Tháng 2': sheetOf(2026, 2, { food: [['cơm', 28, 10_000]] }),
      'FILE26 Tháng 3': sheetOf(2026, 3, { food: [['cơm', 31, 30_000]] }),
    });
    expect(reply).toContain('Tổng chi tăng 20.000đ (+200%): 10.000đ → 30.000đ');
  });

  it('tháng kia chưa chi gì → không chia cho 0', async () => {
    const { reply } = await ask('/thang', { ...SHEETS, 'FILE26 Tháng 11': sheetOf(2026, 11, {}) });
    expect(reply).toContain('Tổng chi tăng 120.000đ: 0đ → 120.000đ');
  });
});

describe('tên nhóm trên sheet không trùng nhãn của bot', () => {
  const odd = (eatOutTitle: string, eatOutLabel?: unknown) => ({
    'FILE26 Tháng 10': sheetOf(2026, 10, { food: [['cơm', 5, 100_000]], eatOut: [['phở', 30, 300_000]], eatOutTitle, eatOutLabel }),
    'FILE26 Tháng 11': sheetOf(2026, 11, { food: [['cơm', 5, 150_000]], eatOut: [['lẩu', 8, 100_000]], eatOutTitle, eatOutLabel }),
    'FILE26 Tháng 12': sheetOf(2026, 12, { food: [['cơm', 3, 80_000]], eatOut: [['bún', 24, 40_000]], eatOutTitle, eatOutLabel }),
  });

  // Ô nhãn trỏ vào ô trống thì Excel trả số 0.
  it.each([['Ăn hàng', undefined], ['ăn Ngoài ', undefined], ['Ăn ngoài', 0]])(
    'tiêu đề "%s", nhãn %s → vẫn hiện Ăn ngoài, đủ tổng nhóm và chênh lệch', async (title, label) => {
      const { reply } = await ask('/thang 11', odd(title, label));
      expect(reply).toMatch(/Ăn ngoài\s+100\.000đ\n/);
      expect(reply).toMatch(/Ăn ngoài\s+-200\.000đ/);
    });

  it('so cùng kỳ: khoản ăn ngoài không bị cộng nhầm vào nhóm phía trên', async () => {
    const { reply } = await ask('/thang', odd('Ăn hàng'));
    expect(reply).toMatch(/Ăn uống sinh hoạt\s+-70\.000đ/);
    expect(reply).toMatch(/Ăn ngoài\s+-60\.000đ/);
  });

  it('cộng theo dòng không khớp bảng tổng hợp → chỉ so tổng chi, không hiện số theo nhóm', async () => {
    const broken = sheetOf(2026, 12, { food: [['cơm', 3, 80_000]] });
    broken[1]![13] = 999_000;
    const { reply } = await ask('/thang', { ...SHEETS, 'FILE26 Tháng 12': broken });
    expect(reply).toContain('Tổng chi giảm 270.000đ');
    expect(reply).toContain('Không tách được chênh lệch theo nhóm');
  });
});

describe('qua năm', () => {
  const JAN = { ...SHEETS, 'FILE27 Tháng 1': sheetOf(2027, 1, { food: [['cơm', 2, 90_000]] }) };

  it('tháng 1/2027 so với tháng 12 trong file 2026', async () => {
    at(2027, 1, 5);
    const { reply, read } = await ask('/thang', JAN);
    expect(read).toEqual(['FILE26 Tháng 12', 'FILE27 Tháng 1']);
    expect(reply).toContain('So với tháng 12/2026, tính đến hết ngày 5');
    expect(reply).toContain('80.000đ → 90.000đ');
  });

  it('đầu 2027 gõ /thang 12 → tháng 12/2026', async () => {
    at(2027, 1, 5);
    const { reply, read } = await ask('/thang 12', JAN);
    expect(read).toEqual(['FILE26 Tháng 11', 'FILE26 Tháng 12']);
    expect(reply).toContain('<b>Tháng 12/2026</b>');
  });

  it('tháng 1/2026: không có file 2025 → vẫn xem được, nói rõ chưa so được', async () => {
    const { reply } = await ask('/thang 1', { 'FILE26 Tháng 1': sheetOf(2026, 1, { food: [['cơm', 2, 90_000]] }) });
    expect(reply).toContain('<b>Tổng chi: 90.000đ</b>');
    expect(reply).toContain('Chưa so sánh được: Bot chưa có file Excel cho năm 2025.');
  });

  it('năm chưa có file → báo thiếu file', async () => {
    const { reply, read } = await ask('/thang 5/2025', SHEETS);
    expect(reply).toContain('Bot chưa có file Excel cho năm 2025.');
    expect(read).toEqual([]);
  });
});

describe('lỗi', () => {
  it('không đọc được tháng để so → vẫn trả tháng cần xem', async () => {
    const { reply } = await ask('/thang 11', { ...SHEETS, 'FILE26 Tháng 10': 503 });
    expect(reply).toContain('<b>Tổng chi: 500.000đ</b>');
    expect(reply).toContain('chưa đọc được tháng 10');
  });

  it('access token hết hạn → chỉ đổi refresh token một lần cho cả hai lượt đọc', async () => {
    const { reply, exchanges } = await ask('/thang 11', SHEETS, true);
    expect(exchanges).toBe(1);
    expect(reply).toContain('<b>So với tháng 10</b>');
  });

  it('không đọc được tháng cần xem → báo, không im lặng', async () => {
    const { reply } = await ask('/thang 11', { ...SHEETS, 'FILE26 Tháng 11': 503 });
    expect(reply).toContain('Chưa đọc được tháng 11');
  });

  it.each(['/thang 13', '/thang abc', '/thang 1 2 3', '/thang 11 11'])(
    '%s → hướng dẫn cách gõ, không đọc file', async (text) => {
      const { reply, read } = await ask(text, SHEETS);
      expect(reply).toContain('/thang 11 8');
      expect(read).toEqual([]);
    });
});

describe('parseMonthQuery', () => {
  const today = { y: 2026, m: 12, d: 24 };
  it.each([
    ['', 2026, 12, 2026, 11], ['t11', 2026, 11, 2026, 10], ['3/27', 2027, 3, 2027, 2],
    ['1-2027', 2027, 1, 2026, 12], ['11 8', 2026, 11, 2026, 8],
  ])('"%s"', (args, y, m, by, bm) =>
    expect(parseMonthQuery(args, today))
      .toEqual({ ok: true, month: { y, m }, base: { y: by, m: bm } }));
});
