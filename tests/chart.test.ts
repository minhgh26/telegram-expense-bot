import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { shortVND } from '../src/chart/charts';
import type { Env } from '../src/env';
import worker from '../src/index';
import { parseChartQuery } from '../src/parse/chart';

/** Tin `/bieudo ...` đi vào → sheet nào được đọc, bot gửi ảnh hay chữ. Graph và D1 đều giả. */
const GROUPS = ['Ăn uống sinh hoạt', 'Ăn ngoài', 'Linh tinh', 'Chi tiêu bắt buộc',
  'Chi tiêu khác', 'Phương tiện di chuyển'];

/** Bảng tổng hợp M:O của một tháng, tiền theo thứ tự của GROUPS. */
const month = (...amounts: number[]) => [
  ['Phân loại', 'Số tiền', ''],
  ...GROUPS.map((g, i) => [g, amounts[i] ?? 0, '']),
  ['Đầu tư', 9_000_000, ''],
  ['Tổng chi', amounts.reduce((a, b) => a + b, 0), ''],
  ['Thu nhập', 20_000_000, ''],
];

interface Reply { photo: Uint8Array | null; text: string }

async function ask(
  text: string, sheets: Record<string, unknown[][]>, photoStatus = 200,
): Promise<{ replies: Reply[]; read: string[] }> {
  const read: string[] = [];
  const replies: Reply[] = [];
  const stmt = () => ({
    bind: () => stmt(),
    run: async () => ({ meta: { changes: 1 } }),
    first: async () => ({ refresh_token: 'R', access_token: 'A', expires_at: Date.now() + 3_600_000 }),
    all: async () => ({ results: [] }),
  });
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    if (url.endsWith('/sendPhoto')) {
      if (photoStatus !== 200) return new Response('lỗi', { status: photoStatus });
      const form = init.body as FormData;
      replies.push({
        photo: new Uint8Array(await (form.get('photo') as unknown as Blob).arrayBuffer()),
        text: String(form.get('caption')),
      });
      return Response.json({});
    }
    if (url.includes('api.telegram.org')) {
      replies.push({ photo: null, text: JSON.parse(init.body as string).text });
      return Response.json({});
    }
    const [, file, sheet, range] =
      /items\/(\w+)\/.*worksheets\('([^']+)'\)\/range\(address='([^']+)'\)/.exec(url)!;
    const key = `${file} ${decodeURIComponent(sheet!)}`;
    read.push(key);
    return sheets[key]
      ? Response.json({ address: `S!${range}`, values: sheets[key] })
      : new Response('lỗi', { status: 500 });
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
  return { replies, read };
}

/** Giải nén PNG: kích thước và số điểm ảnh của từng màu trong bảng màu. */
async function decode(png: Uint8Array) {
  expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const view = new DataView(png.buffer);
  const chunks: Record<string, Uint8Array> = {};
  for (let at = 8; at < png.length;) {
    const size = view.getUint32(at);
    chunks[String.fromCharCode(...png.subarray(at + 4, at + 8))] = png.slice(at + 8, at + 8 + size);
    at += size + 12;
  }
  const header = new DataView(chunks.IHDR!.buffer);
  const width = header.getUint32(0);
  const height = header.getUint32(4);
  const raw = new Uint8Array(await new Response(
    new Blob([chunks.IDAT!]).stream().pipeThrough(new DecompressionStream('deflate')),
  ).arrayBuffer());
  expect(raw).toHaveLength((width + 1) * height);
  const at = (x: number, y: number) => {
    const i = raw[y * (width + 1) + 1 + x]! * 3;
    return [...chunks.PLTE!.subarray(i, i + 3)].map((c) => c.toString(16).padStart(2, '0')).join('');
  };
  return { width, height, at };
}

const BAR = '257de0';
const PALE = '9dc8f7';
/** Các đoạn liền nhau cùng màu trên một hàng, tính bằng điểm ảnh. */
function runs(img: Awaited<ReturnType<typeof decode>>, y: number, color: string): number[] {
  const result: number[] = [];
  let len = 0;
  for (let x = 0; x <= img.width; x++) {
    if (x < img.width && img.at(x, y) === color) len += 1;
    else if (len) { result.push(len); len = 0; }
  }
  return result;
}

const at = (y: number, m: number, d: number) => vi.setSystemTime(Date.UTC(y, m - 1, d, 5));
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); at(2026, 3, 25); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const SHEETS = {
  'FILE26 Tháng 1': month(1_000_000, 1_000_000),
  'FILE26 Tháng 2': month(4_000_000),
  'FILE26 Tháng 3': month(1_000_000, 0, 500_000),
};

describe('/bieudo — một tháng theo nhóm', () => {
  it('gửi ảnh, độ dài thanh tỉ lệ với số tiền, bỏ nhóm 0đ', async () => {
    const { replies, read } = await ask('/bieudo', SHEETS);
    expect(read).toEqual(['FILE26 Tháng 3']);
    expect(replies).toHaveLength(1);
    expect(replies[0]!.text).toBe(
      'Tháng 3: tổng chi 1.500.000đ. Nhiều nhất là Ăn uống sinh hoạt, 1.000.000đ (67%).',
    );
    const img = await decode(replies[0]!.photo!);
    expect([img.width, img.height]).toEqual([1080, 432]);
    expect(runs(img, 216 + 34, BAR)).toEqual([968]);
    expect(runs(img, 216 + 104 + 34, BAR)).toEqual([484]);
  });

  it('xem tháng cũ', async () => {
    const { replies, read } = await ask('/bieudo 2', SHEETS);
    expect(read).toEqual(['FILE26 Tháng 2']);
    expect(replies[0]!.text).toContain('Tháng 2: tổng chi 4.000.000đ');
  });

  it('tháng chưa có khoản nào thì trả lời bằng chữ', async () => {
    const { replies } = await ask('/bieudo', { 'FILE26 Tháng 3': month() });
    expect(replies).toEqual([{ photo: null, text: 'Tháng 3 chưa có khoản chi nào để vẽ.' }]);
  });

  it('không đọc được file thì nói rõ', async () => {
    const { replies } = await ask('/bieudo', {});
    expect(replies[0]!.text).toContain('Chưa đọc được tháng 3');
  });

  it('Telegram không nhận ảnh thì vẫn trả số bằng chữ', async () => {
    const { replies } = await ask('/bieudo', SHEETS, 400);
    expect(replies).toHaveLength(1);
    expect(replies[0]!.text).toContain('tổng chi 1.500.000đ');
    expect(replies[0]!.text).toContain('Chưa gửi được ảnh');
  });
});

describe('/bieudo nam — một năm theo tháng', () => {
  it('đọc các tháng đã tới, tháng này vẽ nhạt, trung bình không tính tháng này', async () => {
    const { replies, read } = await ask('/bieudo nam', SHEETS);
    expect(read).toEqual(['FILE26 Tháng 3', 'FILE26 Tháng 1', 'FILE26 Tháng 2']);
    expect(replies[0]!.text).toBe(
      'Năm 2026: tổng chi 7.500.000đ. Cao nhất là tháng 2, 4.000.000đ. '
      + 'Trung bình 3.000.000đ/tháng (2 tháng đã qua có khoản chi).',
    );
    const img = await decode(replies[0]!.photo!);
    const BASE = 676;
    expect(runs(img, BASE - 10, BAR)).toEqual([48, 48]);
    expect(runs(img, BASE - 10, PALE)).toEqual([48]);
    // Tháng 1 cao bằng nửa tháng 2.
    expect(runs(img, BASE - 215, BAR)).toHaveLength(2);
    expect(runs(img, BASE - 225, BAR)).toHaveLength(1);
  });

  it('thiếu một tháng thì vẫn vẽ và nói rõ tháng nào', async () => {
    const { 'FILE26 Tháng 1': _, ...rest } = SHEETS;
    const { replies } = await ask('/bieudo 2026', rest);
    expect(replies[0]!.photo).not.toBeNull();
    expect(replies[0]!.text).toContain('⚠️ Chưa đọc được tháng 1, số trên chưa gồm.');
  });

  it('năm chưa có file hoặc chưa tới', async () => {
    expect((await ask('/bieudo 2025', {})).replies[0]!.text).toContain('chưa có file Excel cho năm 2025');
    expect((await ask('/bieudo 2027', {})).replies[0]!.text).toBe('Năm 2027 chưa có khoản chi nào để vẽ.');
  });
});

describe('phần chữ sau /bieudo', () => {
  const today = { y: 2026, m: 12, d: 25 };
  it.each(['nam', 'năm', 'NAM', 'nam 2026', '2026'])('%s → năm 2026', (arg) => {
    expect(parseChartQuery(arg, today)).toEqual({ ok: true, kind: 'year', year: 2026 });
  });
  it.each([['', 12], ['11', 11], ['11/2026', 11]])('%s → tháng', (arg, m) => {
    expect(parseChartQuery(arg, today)).toEqual({ ok: true, kind: 'month', month: { y: 2026, m } });
  });
  it.each(['abc', '13', '11 8'])('%s → hướng dẫn cách gõ', (arg) => {
    expect(parseChartQuery(arg, today)).toMatchObject({ ok: false });
  });
});

it('số tiền ngắn trên đầu cột', () => {
  expect([650_000, 999_600, 7_000_000, 12_450_000, 123_400_000].map(shortVND))
    .toEqual(['650k', '1tr', '7tr', '12,5tr', '123tr']);
});
