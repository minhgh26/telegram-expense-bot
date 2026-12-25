import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../src/env';
import { handleBackup, weeklyBackup } from '../src/handlers/backup';

const T = 46_381;
/** Giờ VN → mốc UTC. 28/12/2026 là thứ Hai. */
const vn = (y: number, m: number, d: number, h: number, min = 0) => Date.UTC(y, m - 1, d, h - 7, min);
const MONDAY = vn(2026, 12, 28, 8);

const ROW = ['gửi xe', T, 5000];
const DOUBLED = [ROW, ROW];

interface World {
  /** Tên các file trong thư mục sao lưu; null = chưa có thư mục */
  backups: string[] | null;
  /** Dòng của sheet tháng trong file gốc, và trong mọi bản sao lưu cũ */
  live?: unknown[][]; old?: unknown[][];
  sheetFails?: boolean; uploadFails?: boolean; tokenDead?: boolean; ai?: (model: string, input: unknown) => Promise<unknown>; body?: string;
}

function setup(w: World) {
  const sent: string[] = [];
  const uploads: string[] = [];
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('fetch', vi.fn(async (raw: string, init: RequestInit = {}) => {
    const url = decodeURIComponent(raw);
    if (url.includes('api.telegram.org')) {
      sent.push(JSON.parse(init.body as string).text);
      return json({});
    }
    if (url.includes('login.microsoftonline.com')) return json({ error: 'invalid_grant' }, 400);
    if (url === 'https://download/x') return new Response(w.body ?? 'PK-noi-dung');
    if (init.method === 'PUT') {
      if (w.uploadFails) return json({}, 503);
      const name = /Sao lưu\/(.+):\/content\?@microsoft\.graph\.conflictBehavior=fail$/.exec(url)![1]!;
      expect((init.headers as Record<string, string>)['content-type']).toContain('spreadsheetml');
      uploads.push(name);
      w.backups = [...(w.backups ?? []), name];
      return json({}, 201);
    }
    if (init.method === 'POST') return json({}, w.backups ? 409 : 201);
    if (url.includes('/children?')) {
      return w.backups ? json({ value: w.backups.map((name) => ({ id: `B:${name}`, name })) }) : json({}, 404);
    }
    if (url.includes('/worksheets')) {
      if (w.sheetFails) return json({}, 500);
      const month = /worksheets\('(.+?)'\)/.exec(url)![1]!;
      const rows = url.includes('/items/B:') ? w.old ?? [] : w.live ?? [];
      return json({ address: `${month}!A1:C9`, values: month === 'Tháng 12' ? rows : [] });
    }
    const year = url.includes('/items/F2027') ? 2027 : 2026;
    return json({
      name: `Chi tiêu ${year}.xlsx`, parentReference: { id: 'P' },
      '@microsoft.graph.downloadUrl': 'https://download/x',
    });
  }));
  const token = {
    refresh_token: 'R', access_token: w.tokenDead ? null : 'A', expires_at: Date.now() + 3_600_000,
  };
  const env = {
    DB: { prepare: () => ({ first: async () => token }) } as unknown as D1Database,
    MS_CLIENT_ID: 'C', DRIVE_ITEM_ID: 'F2026', DRIVE_ITEM_ID_2027: 'F2027',
    ...(w.ai ? { AI: { run: w.ai } } : {}),
    TELEGRAM_BOT_TOKEN: 'BOT', TELEGRAM_SECRET: 'S', ALLOWED_CHAT_ID: '7,8',
  } as unknown as Env;
  return { env, sent, uploads };
}

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('sao lưu hằng tuần', () => {
  it('thứ Hai 8h: lần đầu, tạo thư mục, lưu file, báo dòng nghi trùng', async () => {
    const { env, sent, uploads } = setup({ backups: null, live: DOUBLED });
    await weeklyBackup(env, MONDAY);
    expect(uploads).toEqual(['Chi tiêu 2026 - 2026-12-28.xlsx']);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('Chi tiêu 2026 - 2026-12-28.xlsx');
    expect(sent[0]).toContain('25/12 · gửi xe · 5.000đ × 2');
    expect(sent[0]).toContain('Tháng 12: dòng 1, 2');
  });

  it.each([
    ['thứ Hai 7:55', vn(2026, 12, 28, 7, 55)], ['thứ Hai 9:00', vn(2026, 12, 28, 9)],
    ['Chủ nhật 8:00', vn(2026, 12, 27, 8)],
  ])('%s: không gọi mạng', async (_n, now) => {
    const { env } = setup({ backups: [] });
    await weeklyBackup(env, now);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('nhịp sau trong cùng giờ: đã có file thì im lặng', async () => {
    const { env, sent, uploads } = setup({ backups: [], live: DOUBLED });
    await weeklyBackup(env, MONDAY);
    await weeklyBackup(env, MONDAY + 300_000);
    expect(uploads).toHaveLength(1);
    expect(sent).toHaveLength(1);
  });

  it('nhóm đã có trong bản sao lưu trước: chỉ báo số lượng', async () => {
    const { env, sent } = setup({
      backups: ['Chi tiêu 2026 - 2026-12-21.xlsx'], live: DOUBLED, old: DOUBLED,
    });
    await weeklyBackup(env, MONDAY);
    expect(sent[0]).toContain('Không có dòng nghi trùng y hệt mới');
    expect(sent[0]).toContain('Còn 1 nhóm đã báo lần trước');
  });

  it('tháng 1: sao lưu cả file năm cũ và năm mới', async () => {
    const { env, uploads } = setup({ backups: [] });
    await weeklyBackup(env, vn(2027, 1, 4, 8));
    expect(uploads).toEqual(['Chi tiêu 2026 - 2027-01-04.xlsx', 'Chi tiêu 2027 - 2027-01-04.xlsx']);
  });

  it('không đọc được sheet: vẫn sao lưu và nói rõ chưa đối chiếu', async () => {
    const { env, sent, uploads } = setup({ backups: [], sheetFails: true });
    await weeklyBackup(env, MONDAY);
    expect(uploads).toHaveLength(1);
    expect(sent[0]).toContain('Chưa đối chiếu được');
  });

  it('lỗi tải lên: im lặng để thử lại, nhịp 8:55 mới báo', async () => {
    const { env, sent } = setup({ backups: [], uploadFails: true });
    await weeklyBackup(env, MONDAY);
    expect(sent).toEqual([]);
    await weeklyBackup(env, vn(2026, 12, 28, 8, 55));
    expect(sent[0]).toContain('Chưa sao lưu được');
  });

  it('nội dung tải về không phải Excel: không lưu', async () => {
    const { env, uploads } = setup({ backups: [], body: '<html>' });
    await weeklyBackup(env, MONDAY);
    expect(uploads).toEqual([]);
  });
});

describe('/saoluu', () => {
  it('chạy ngay, tên có giờ, liệt kê cả nhóm đã báo', async () => {
    const { env, sent, uploads } = setup({
      backups: ['Chi tiêu 2026 - 2026-12-21.xlsx'], live: DOUBLED, old: DOUBLED,
    });
    await handleBackup(env, 8, vn(2026, 12, 25, 12, 10));
    expect(uploads).toEqual(['Chi tiêu 2026 - 2026-12-25 12h10.xlsx']);
    expect(sent[0]).toContain('gửi xe');
  });

  it('hết hiệu lực xác thực → chỉ sang /reauth', async () => {
    const { env, sent } = setup({ backups: [], tokenDead: true });
    await handleBackup(env, 8, MONDAY);
    expect(sent[0]).toContain('/reauth');
  });
});

describe('AI so nghĩa', () => {
  const TWO_WAYS = [['cà phê', T, 35_000], ['cafe sữa', T, 35_000]];
  const answer = (content: string) => vi.fn(async () => ({ choices: [{ message: { content } }] }));

  it('AI chọn cặp → hiện trong tin, kèm chỗ của hai dòng', async () => {
    const ai = answer('[1]');
    const { env, sent } = setup({ backups: [], live: TWO_WAYS, ai });
    await weeklyBackup(env, MONDAY);
    expect(ai).toHaveBeenCalledOnce();
    expect(sent[0]).toContain('25/12 · 35.000đ: "cà phê" và "cafe sữa"');
    expect(sent[0]).toContain('Tháng 12: dòng 1, 2');
  });

  it('AI nói không, hoặc trả số ngoài danh sách → không báo cặp nào', async () => {
    for (const text of ['[]', '[7]']) {
      const { env, sent } = setup({ backups: [], live: TWO_WAYS, ai: answer(text) });
      await weeklyBackup(env, MONDAY);
      expect(sent[0]).not.toContain('🤖');
    }
  });

  it('không có cặp nào cần hỏi → không tốn lượt AI', async () => {
    const ai = answer('[]');
    const { env } = setup({ backups: [], live: DOUBLED, ai });
    await weeklyBackup(env, MONDAY);
    expect(ai).not.toHaveBeenCalled();
  });

  it.each([
    ['hết lượt miễn phí', async () => { throw new Error('3036: daily free allocation'); }, 'Hết lượt AI miễn phí'],
    ['trả lời lạc đề', answer('tôi không biết'), 'AI không so được'],
    ['chưa bật AI', undefined, 'AI không so được'],
  ])('%s → vẫn sao lưu, nói rõ trong tin', async (_n, ai, expected) => {
    const { env, sent, uploads } = setup({ backups: [], live: TWO_WAYS, ai });
    await weeklyBackup(env, MONDAY);
    expect(uploads).toHaveLength(1);
    expect(sent[0]).toContain(expected);
  });
});
