// @ts-expect-error dự án không cài @types/node; vitest chạy trên Node nên có sẵn module này
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../src/env';
import worker from '../src/index';
import { fromExcelSerial, toExcelSerial } from '../src/parse/date';
import { nextStatement } from '../src/parse/due';

/** Tin `/han` và cron đi vào → bot nhắn gì. D1 là SQLite thật trong bộ nhớ; Graph và Telegram giả. */
type Item = [description: string, date: [y: number, m: number, d: number] | null, amount: number];

const sheetOf = (items: Item[]) => [
  ['Ăn ngoài', '', ''], ['Mô tả chi tiêu', 'Ngày', 'số tiền'],
  ...items.map(([t, d, a]) => [t, d ? toExcelSerial({ y: d[0], m: d[1], d: d[2] }) : '', a]),
  ['Tổng cộng', '', items.reduce((s, i) => s + i[2], 0)],
];

const SHEETS: Record<string, Item[]> = {
  'FILE26 Tháng 11': [
    ['[hsbc] đúng ngày chốt trước', [2026, 11, 7], 1_000_000],
    ['[hsbc] siêu thị', [2026, 11, 8], 200_000],
    ['[vpb] thẻ khác', [2026, 11, 20], 5_000_000],
    ['tiền mặt', [2026, 11, 20], 7_000_000],
  ],
  'FILE26 Tháng 12': [
    ['[hsbc] đúng ngày chốt', [2026, 12, 7], 30_000],
    ['[hsbc] kỳ sau', [2026, 12, 8], 400_000],
    ['[hsbc] thiếu ngày', null, 9_000],
  ],
  'FILE27 Tháng 1': [['[hsbc] tết', [2027, 1, 5], 100_000]],
};

function setup() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`CREATE TABLE outbox (id INTEGER PRIMARY KEY, chat_id, payload_json, attempts, last_error);
    CREATE TABLE ms_token (id, refresh_token, access_token, expires_at);
    INSERT INTO ms_token VALUES (1, 'R', 'A', 9e15)`);
  const stmt = (sql: string, args: unknown[] = []) => ({
    bind: (...a: unknown[]) => stmt(sql, a),
    run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...args).changes) } }),
    first: async () => sqlite.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: sqlite.prepare(sql).all(...args) }),
  });
  const state = { graphDown: false, telegramDown: false, reads: 0 };
  const sent: { chat: number; text: string }[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    if (url.includes('api.telegram.org')) {
      if (state.telegramDown) return new Response('lỗi', { status: 502 });
      const body = JSON.parse(init.body as string);
      sent.push({ chat: body.chat_id, text: body.text });
      return Response.json({});
    }
    state.reads += 1;
    if (state.graphDown) return new Response('lỗi', { status: 400 });
    const [, file, sheet] = /items\/(\w+)\/.*worksheets\('([^']+)'\)/.exec(url)!;
    const values = sheetOf(SHEETS[`${file} ${decodeURIComponent(sheet!)}`] ?? []);
    return Response.json({ address: `S!A1:C${values.length}`, values });
  }));
  const env = {
    DB: { prepare: stmt } as unknown as D1Database,
    MS_CLIENT_ID: 'C', TELEGRAM_BOT_TOKEN: 'B', TELEGRAM_SECRET: 'S', ALLOWED_CHAT_ID: '1,2',
    DRIVE_ITEM_ID: 'FILE26', DRIVE_ITEM_ID_2027: 'FILE27',
  } as Env;
  return {
    state, sent,
    say: async (text: string, from = 1) => {
      sent.length = 0;
      await worker.fetch(new Request('https://w.example/', {
        method: 'POST', headers: { 'x-telegram-bot-api-secret-token': 'S' },
        body: JSON.stringify({ message: { chat: { id: from }, from: { id: from }, text, date: 0 } }),
      }), env);
      expect(sent).toHaveLength(1);
      return sent.pop()!.text;
    },
    cron: async () => {
      sent.length = 0;
      await worker.scheduled({} as ScheduledController, env);
      return sent.map((s) => s.text);
    },
  };
}

/** Giờ VN */
const at = (y: number, m: number, d: number, h = 9) => vi.setSystemTime(Date.UTC(y, m - 1, d, h - 7));
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); at(2026, 12, 10); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('/han', () => {
  it('chưa đặt gì → chỉ cách đặt', async () =>
    expect(await setup().say('/han')).toContain('/han hsbc 7 22'));

  it('đặt ngày → lưu, trả lời hạn tới và số cần trả của đúng kỳ', async () => {
    const bot = setup();
    const reply = [
      '💳 <b>Thẻ HSBC</b> · chốt 7, hạn 22',
      'Hạn tới: 22/12 (còn 12 ngày)',
      'Cần trả: <b>230.000đ</b> (kỳ 08/11–07/12)',
      'Chưa tính 9.000đ của các khoản thiếu ngày.',
    ].join('\n');
    expect(await bot.say('/han hsbc 7 22')).toBe(`✅ Đã lưu.\n\n${reply}`);
    expect(await bot.say('/han')).toBe(reply);
  });

  it('nhiều dòng một tin, sửa lại, rồi tắt', async () => {
    const bot = setup();
    const both = await bot.say('/han hsbc 7 22\nvpb 26 10');
    expect(both).toContain('Thẻ HSBC');
    expect(both).toContain('chốt 26, hạn 10');
    expect(await bot.say('/han vpb 25 9')).toContain('chốt 25, hạn 9');
    expect(await bot.say('/han hsbc tắt')).not.toContain('HSBC');
  });

  it.each(['/han hsbc', '/han hsbc 7', '/han hsbc 0 22', '/han hsbc 7 32', '/han acb 7 22',
    '/han vpb 1 2\nhsbc 7'])('%s → báo lỗi, không lưu gì', async (text) => {
    const bot = setup();
    expect(await bot.say(text)).toContain('chưa đổi gì');
    expect(await bot.say('/han')).toContain('Chưa đặt hạn trả');
  });

  it('OneDrive lỗi → vẫn lưu và nói rõ thiếu số tiền', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const bot = setup();
    bot.state.graphDown = true;
    const reply = await bot.say('/han hsbc 7 22');
    expect(reply).toContain('✅ Đã lưu');
    expect(reply).toContain('Chưa đọc được file Excel');
    expect(reply).not.toContain('Cần trả');
  });
});

describe('nhắc trước hạn', () => {
  it('đúng một tin, từ 9 giờ sáng trước hạn 3 ngày, về tài khoản đã đặt', async () => {
    const bot = setup();
    await bot.say('/han hsbc 7 22', 2);
    at(2026, 12, 18, 23); expect(await bot.cron()).toEqual([]);
    at(2026, 12, 19, 8); expect(await bot.cron()).toEqual([]);
    at(2026, 12, 19, 9);
    expect(await bot.cron()).toEqual([[
      '🔔 Sắp đến hạn trả', '💳 <b>Thẻ HSBC</b>', 'Hạn trả: <b>22/12</b> (còn 3 ngày)',
      'Cần trả: <b>230.000đ</b>', 'Kỳ 08/11–07/12, 2 khoản.',
      'Chưa tính 9.000đ của các khoản thiếu ngày.', '',
      'Số này cộng từ các khoản đã ghi, chưa gồm phí và lãi. Đối chiếu với app trước khi trả.',
    ].join('\n')]);
    expect(bot.sent[0]!.chat).toBe(2);
    expect(await bot.cron()).toEqual([]);
    at(2026, 12, 22); expect(await bot.cron()).toEqual([]);
  });

  it('kỳ sau được nhắc tiếp, cộng qua hai file năm', async () => {
    const bot = setup();
    await bot.say('/han hsbc 7 22');
    at(2026, 12, 19); await bot.cron();
    at(2027, 1, 19);
    expect((await bot.cron())[0]).toContain('Cần trả: <b>500.000đ</b>');
  });

  it('kỳ không có khoản nào → không nhắn, không đọc lại file', async () => {
    const bot = setup();
    await bot.say('/han spl 7 22');
    at(2026, 12, 19);
    expect(await bot.cron()).toEqual([]);
    const { reads } = bot.state;
    await bot.cron();
    expect(bot.state.reads).toBe(reads);
  });

  it('OneDrive lỗi → thử lại; tới 12 giờ vẫn lỗi thì nhắc không kèm số tiền', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const bot = setup();
    await bot.say('/han hsbc 7 22');
    bot.state.graphDown = true;
    at(2026, 12, 19, 9); expect(await bot.cron()).toEqual([]);
    at(2026, 12, 19, 12);
    const [text] = await bot.cron();
    expect(text).toContain('Chưa đọc được file Excel');
    expect(await bot.cron()).toEqual([]);
  });

  it('Telegram lỗi → lượt sau nhắc lại', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const bot = setup();
    await bot.say('/han hsbc 7 22');
    at(2026, 12, 19);
    bot.state.telegramDown = true;
    expect(await bot.cron()).toEqual([]);
    bot.state.telegramDown = false;
    expect(await bot.cron()).toHaveLength(1);
  });

  it('chốt sát hạn: đợi qua ngày chốt rồi mới nhắc', async () => {
    const bot = setup();
    await bot.say('/han hsbc 20 22');
    at(2026, 12, 20); expect(await bot.cron()).toEqual([]);
    at(2026, 12, 21); expect(await bot.cron()).toHaveLength(1);
  });
});

describe('kỳ sao kê', () => {
  const show = (cutoff: number, due: number, y: number, m: number, d: number) => {
    const s = nextStatement(cutoff, due, { y, m, d });
    return [s.first, s.last, s.due].map((n) => Object.values(fromExcelSerial(n)).join('-'));
  };
  it('hạn trả nằm ở tháng sau ngày chốt, qua năm mới', () =>
    expect(show(26, 10, 2026, 12, 25)).toEqual(['2026-11-27', '2026-12-26', '2027-1-10']));
  it('đúng ngày hạn vẫn là kỳ này, hôm sau sang kỳ mới', () => {
    expect(show(7, 22, 2026, 12, 22)[2]).toBe('2026-12-22');
    expect(show(7, 22, 2026, 12, 23)).toEqual(['2026-12-8', '2027-1-7', '2027-1-22']);
  });
  it('ngày 31 ở tháng ngắn là ngày cuối tháng', () =>
    expect(show(31, 15, 2027, 3, 1)).toEqual(['2027-2-1', '2027-2-28', '2027-3-15']));
});
