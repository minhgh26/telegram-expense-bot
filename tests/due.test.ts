// @ts-expect-error dự án không cài @types/node; vitest chạy trên Node nên có sẵn module này
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DueRule } from '../src/db';
import { d1Of } from './d1';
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
    ['[vpb] xăng', [2026, 12, 24], 70_000],
    ['[vpb] ngày cuối năm', [2026, 12, 31], 8_000],
  ],
  'FILE27 Tháng 1': [['[hsbc] tết', [2027, 1, 5], 100_000]],
};

function setup() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`CREATE TABLE outbox (id INTEGER PRIMARY KEY, chat_id, payload_json, attempts, last_error, created_at);
    CREATE TABLE ms_token (id, refresh_token, access_token, expires_at);
    INSERT INTO ms_token VALUES (1, 'R', 'A', 9e15)`);
  const state = { graphDown: false, telegramDown: false, reads: 0 };
  const sent: { chat: number; text: string; button?: string }[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    if (url.includes('api.telegram.org')) {
      if (state.telegramDown) return new Response('lỗi', { status: 502 });
      const body = JSON.parse(init.body as string);
      if (!url.endsWith('/sendMessage')) return Response.json({});
      sent.push({
        chat: body.chat_id, text: body.text,
        button: body.reply_markup?.inline_keyboard[0][0].callback_data,
      });
      return Response.json({ result: { message_id: 1 } });
    }
    state.reads += 1;
    if (state.graphDown) return new Response('lỗi', { status: 400 });
    const [, file, sheet] = /items\/(\w+)\/.*worksheets\('([^']+)'\)/.exec(url)!;
    const values = sheetOf(SHEETS[`${file} ${decodeURIComponent(sheet!)}`] ?? []);
    return Response.json({ address: `S!A1:C${values.length}`, values });
  }));
  const env = {
    DB: d1Of(sqlite),
    MS_CLIENT_ID: 'C', TELEGRAM_BOT_TOKEN: 'B', TELEGRAM_SECRET: 'S', ALLOWED_CHAT_ID: '1,2',
    DRIVE_ITEM_ID: 'FILE26', DRIVE_ITEM_ID_2027: 'FILE27',
  } as Env;
  const post = async (update: unknown) => {
    sent.length = 0;
    await worker.fetch(new Request('https://w.example/', {
      method: 'POST', headers: { 'x-telegram-bot-api-secret-token': 'S' },
      body: JSON.stringify(update),
    }), env);
  };
  return {
    state, sent,
    /** Đánh dấu khoản HSBC này là chưa bút toán, như nút trên trang web. */
    unpost: (description: string, [y, m, d]: [number, number, number], amount: number, status = 'written') => {
      const id = `w-${description}`;
      const entry = { amount, category: 'eat_out', description, date: { y, m, d }, source: 'hsbc' };
      const log = sqlite.prepare('INSERT INTO entry_event (entry_id, chat_id, action, detail, created_at) VALUES (?, 1, ?, ?, 0)');
      log.run(id, 'received', JSON.stringify(entry));
      log.run(id, status, null);
      sqlite.exec('CREATE TABLE IF NOT EXISTS unposted (entry_id TEXT PRIMARY KEY, marked_at INTEGER NOT NULL)');
      sqlite.prepare('INSERT INTO unposted VALUES (?, 0)').run(id);
    },
    say: async (text: string, from = 1) => {
      await post({ message: { chat: { id: from }, from: { id: from }, text, date: 0 } });
      expect(sent).toHaveLength(1);
      return sent[0]!.text;
    },
    /** Bấm nút dưới tin vừa nhận */
    press: async (data = sent[0]!.button!) => {
      await post({ callback_query: { id: 'q', from: { id: 1 }, data, message: { chat: { id: 1 } } } });
      return sent[0]?.text;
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
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); at(2026, 12, 25); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const ALL = '/han hsbc 7 55 ngày\nvpb 26 45 ngày\nspl 24 10\nzlp 28 4';

describe('/han', () => {
  it('chưa đặt gì → chỉ cách đặt', async () =>
    expect(await setup().say('/han')).toContain('/han hsbc 7 22'));

  it('nguồn mới: coi như đã trả hết tháng trước, chỉ cộng khoản tháng này', async () => {
    const bot = setup();
    const reply = [
      '💳 <b>Thẻ HSBC</b> · chốt 7, miễn lãi 55 ngày',
      'Chưa trả: <b>430.000đ</b> (từ 01/12)',
      'Hạn tới 01/01 (còn 7 ngày): 30.000đ, kỳ 08/11–07/12',
      'Chưa tính 9.000đ của các khoản thiếu ngày.',
    ].join('\n');
    expect(await bot.say('/han hsbc 7 55 ngày')).toBe(`✅ Đã lưu.\n\n${reply}`);
    expect(await bot.say('/han')).toBe(reply);
  });

  it('bốn nguồn một tin: đúng hạn từng nguồn và tổng', async () => {
    const reply = await setup().say(ALL);
    expect(reply).toContain('Hạn tới 01/01');
    expect(reply).toContain('Hạn tới 10/01 (còn 16 ngày): 70.000đ, kỳ 27/11–26/12, chưa chốt');
    expect(reply).toContain('chốt 24, hạn 10');
    expect(reply).toContain('Hạn tới 04/01');
    expect(reply).toContain('Tổng chưa trả: 500.000đ');
  });

  it('sửa lịch rồi tắt', async () => {
    const bot = setup();
    await bot.say(ALL);
    expect(await bot.say('/han vpb 25 9')).toContain('chốt 25, hạn 9');
    expect(await bot.say('/han hsbc tắt')).not.toContain('HSBC');
  });

  it.each(['/han hsbc', '/han hsbc 7', '/han hsbc 0 22', '/han hsbc 7 32', '/han hsbc 7 20 ngày',
    '/han hsbc 7 75 ngày', '/han acb 7 22', '/han vpb 1 2\nhsbc 7'])(
    '%s → báo lỗi, không lưu gì', async (text) => {
      const bot = setup();
      expect(await bot.say(text)).toContain('chưa đổi gì');
      expect(await bot.say('/han')).toContain('Chưa đặt hạn trả');
    });

  it('OneDrive lỗi → vẫn lưu và nói rõ thiếu số tiền', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const bot = setup();
    bot.state.graphDown = true;
    const reply = await bot.say(ALL);
    expect(reply).toContain('✅ Đã lưu');
    expect(reply).toContain('Chưa đọc được file Excel');
    expect(reply).not.toContain('Chưa trả');
  });
});

describe('tin gộp cuối tháng', () => {
  it('mỗi ngày một tin lúc 9 giờ từ 28, gồm phần chưa chốt, về tài khoản đã đặt', async () => {
    const bot = setup();
    await bot.say(ALL, 2);
    at(2026, 12, 27); expect(await bot.cron()).toEqual([]);
    // HSBC hạn 1/1 đã trong khoảng 3 ngày, nhưng chỉ có tin gộp, không có tin riêng.
    for (const d of [28, 29, 30]) {
      at(2026, 12, d);
      expect(await bot.cron()).toEqual([expect.stringContaining('Cuối tháng')]);
      expect(await bot.cron()).toEqual([]);
    }
    at(2026, 12, 31, 8); expect(await bot.cron()).toEqual([]);
    at(2026, 12, 31, 9);
    expect(await bot.cron()).toEqual([[
      '🔔 <b>Cuối tháng, trả thẻ và ví</b>', 'Các khoản chưa trả, đến hết 30/12:',
      '<pre>Thẻ HSBC            430.000đ',
      'Thẻ VPBank           70.000đ',
      'SPayLater                 0đ',
      'Ví trả sau ZaloPay        0đ',
      'Tổng                500.000đ</pre>',
      'Chưa tính 9.000đ của các khoản thiếu ngày.',
      'Số này cộng từ các khoản đã ghi, chưa gồm phí và lãi. Đối chiếu với app trước khi trả.',
    ].join('\n')]);
    expect(bot.sent[0]!.chat).toBe(2);
    expect(await bot.cron()).toEqual([]);
  });

  it('bấm Đã trả hết → không nhắc hạn nữa; khoản ngày 31 dồn sang tháng sau', async () => {
    const bot = setup();
    await bot.say(ALL);
    at(2026, 12, 31); await bot.cron();
    expect(await bot.press()).toContain('đã trả hết các khoản đến 30/12');
    for (const d of [1, 2, 3, 4, 7, 8, 9, 10]) { at(2027, 1, d); expect(await bot.cron()).toEqual([]); }
    at(2027, 1, 31);
    // vpb 31/12 (8.000) + hsbc 5/1 (100.000)
    expect((await bot.cron())[0]).toMatch(/Tổng +108\.000đ/);
  });

  it('bấm ngày 28 → thôi nhắc tới hết tháng dù có tiêu thêm', async () => {
    const bot = setup();
    await bot.say(ALL);
    at(2026, 12, 28); await bot.cron();
    await bot.press();
    for (const d of [28, 29, 30, 31]) { at(2026, 12, d, 10); expect(await bot.cron()).toEqual([]); }
    at(2027, 1, 28);
    expect((await bot.cron())[0]).toMatch(/Tổng +108\.000đ/);
  });

  it('tháng 2 bắt đầu từ ngày 25', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const bot = setup();
    await bot.say(ALL);
    at(2027, 2, 24); expect(await bot.cron()).toEqual([]);
    at(2027, 2, 25); expect(await bot.cron()).toHaveLength(1);
  });

  it('không bấm gì → vẫn nhắc trước hạn của từng nguồn còn nợ', async () => {
    const bot = setup();
    await bot.say(ALL);
    at(2026, 12, 31); await bot.cron();
    at(2027, 1, 1);
    const [text] = await bot.cron();
    expect(text).toContain('Hạn trả: <b>01/01</b> (hôm nay)');
    expect(text).toContain('Cần trả: <b>30.000đ</b>');
    expect(await bot.press()).toContain('Thẻ HSBC: đã trả hết các khoản đến 07/12');
    for (const d of [7, 8, 9, 10]) {
      at(2027, 1, d);
      expect(await bot.cron()).toEqual([expect.stringContaining('Cần trả: <b>70.000đ</b>')]);
      expect(await bot.cron()).toEqual([]);
    }
    at(2027, 1, 11); expect(await bot.cron()).toEqual([]);
  });

  it('bấm nhầm thì hoàn lại được; bấm lại nút cũ không kéo lùi mốc', async () => {
    const bot = setup();
    await bot.say(ALL);
    at(2026, 12, 31); await bot.cron();
    const paid = bot.sent[0]!.button!;
    await bot.press();
    expect(await bot.press()).toContain('chưa trả từ 01/12');
    expect(await bot.say('/han')).toContain('Tổng chưa trả: 508.000đ');
    await bot.press(paid);
    await bot.press('han:paid:46000');
    expect(await bot.say('/han')).toContain('(từ 31/12)');
  });

  it('OneDrive lỗi → thử lại; tới 12 giờ vẫn lỗi thì nhắc không kèm số tiền', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const bot = setup();
    await bot.say(ALL);
    bot.state.graphDown = true;
    at(2026, 12, 31, 9); expect(await bot.cron()).toEqual([]);
    at(2026, 12, 31, 12);
    expect(await bot.cron()).toEqual([expect.stringContaining('Chưa đọc được file Excel')]);
    expect(await bot.cron()).toEqual([]);
  });

  it('Telegram lỗi → lượt sau nhắc lại', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const bot = setup();
    await bot.say(ALL);
    at(2026, 12, 31);
    bot.state.telegramDown = true;
    expect(await bot.cron()).toEqual([]);
    bot.state.telegramDown = false;
    expect(await bot.cron()).toHaveLength(1);
  });

  it('không nợ gì → không nhắn, không đọc lại file', async () => {
    const bot = setup();
    await bot.say('/han spl 24 10');
    at(2026, 12, 31);
    expect(await bot.cron()).toEqual([]);
    const { reads } = bot.state;
    await bot.cron();
    expect(bot.state.reads).toBe(reads);
  });
});

describe('/han <nguồn> nợ <số>', () => {
  it('chỉ trả phần đã chốt: lấy số ngân hàng báo, rồi cộng tiếp khoản mới', async () => {
    const bot = setup();
    await bot.say('/han hsbc 7 55 ngày');
    at(2026, 12, 31); await bot.cron(); await bot.press();
    at(2027, 1, 1, 22);
    expect(await bot.say('/han')).toContain('Chưa trả: <b>0đ</b>');
    const reply = await bot.say('/han hsbc nợ 301.642');
    expect(reply).toContain('Chưa trả: <b>301.642đ</b> (gồm 301.642đ nợ trước 01/01)');
    expect(reply).toContain('Hạn tới 01/01 (hôm nay): 0đ');
    at(2027, 1, 6);
    expect(await bot.say('/han')).toContain('Hạn tới 01/02 (còn 26 ngày): 401.642đ, kỳ 08/12–07/01');
    // Tới hạn thì tin nhắc cũng gồm số này.
    at(2027, 1, 30);
    expect(await bot.cron()).toEqual([expect.stringContaining('401.642đ')]);
  });

  it('khoản đã ghi trong ngày đặt không bị cộng hai lần', async () => {
    const bot = setup();
    await bot.say('/han hsbc 7 55 ngày');
    at(2027, 1, 5);
    expect(await bot.say('/han hsbc no 350k')).toContain('Chưa trả: <b>350.000đ</b> (gồm 250.000đ nợ trước 05/01)');
  });

  it('Đã trả hết xoá nợ cũ, Bấm nhầm trả lại; nút hoàn của tin cũ không cộng trùng', async () => {
    const bot = setup();
    await bot.say('/han hsbc 7 55 ngày');
    at(2027, 1, 1); await bot.say('/han hsbc nợ 200k');
    at(2027, 1, 3); await bot.say('/han'); await bot.press();
    const undo = bot.sent[0]!.button!;
    expect(await bot.say('/han')).toContain('Chưa trả: <b>0đ</b>');
    await bot.press(undo);
    expect(await bot.say('/han')).toContain('Chưa trả: <b>200.000đ</b>');
    await bot.press(`han:unpaid:${toExcelSerial({ y: 2026, m: 11, d: 30 })}`);
    expect(await bot.say('/han')).toContain('Chưa trả: <b>200.000đ</b>');
    await bot.say('/han hsbc nợ 0');
    expect(await bot.say('/han')).toContain('Chưa trả: <b>0đ</b>');
  });

  it('chưa đặt ngày chốt, số không rõ, hay không đọc được Excel → không đổi gì', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const bot = setup();
    expect(await bot.say('/han hsbc 7 55 ngày\nvpb nợ 200k')).toContain('Thẻ VPBank chưa có ngày chốt');
    expect(await bot.say('/han')).toContain('Chưa đặt hạn trả');
    await bot.say('/han hsbc 7 55 ngày');
    expect(await bot.say('/han hsbc nợ 1500')).toContain('chưa đổi gì');
    bot.state.graphDown = true;
    expect(await bot.say('/han hsbc nợ 200k')).toContain('Chưa đọc được file Excel nên chưa đổi gì');
    bot.state.graphDown = false;
    expect(await bot.say('/han')).toContain('Chưa trả: <b>430.000đ</b>');
  });
});

describe('khoản chưa bút toán', () => {
  it('sang kỳ sau, tổng không đổi; trả hết kỳ này thì khoản đó vẫn còn nợ', async () => {
    const bot = setup();
    await bot.say('/han hsbc 7 55 ngày');
    bot.unpost('đúng ngày chốt', [2026, 12, 7], 30_000);
    const reply = await bot.say('/han');
    expect(reply).toContain('Chưa trả: <b>430.000đ</b>');
    expect(reply).toContain('Hạn tới 01/01 (còn 7 ngày): 0đ, kỳ 08/11–07/12');
    await bot.press(`han:paid:${toExcelSerial({ y: 2026, m: 12, d: 7 })}:hsbc`);
    expect(await bot.say('/han')).toContain('Chưa trả: <b>430.000đ</b>');
    // Kỳ sau đến hạn thì nhắc cả khoản đó.
    at(2027, 1, 30);
    expect(await bot.cron()).toEqual([expect.stringContaining('530.000đ')]);
  });

  it('nằm trong số nợ ngân hàng báo: kỳ sắp chốt bớt đi, không cộng hai lần, trả xong vẫn còn', async () => {
    const bot = setup();
    await bot.say('/han hsbc 4 55 ngày');
    at(2027, 1, 2);
    await bot.say('/han hsbc nợ 500k');
    bot.unpost('kỳ sau', [2026, 12, 8], 400_000);
    const reply = await bot.say('/han');
    expect(reply).toContain('Chưa trả: <b>500.000đ</b>');
    expect(reply).toContain('Trong đó 400.000đ chưa bút toán');
    expect(reply).toContain('100.000đ, kỳ 05/12–04/01, chưa chốt');
    at(2027, 1, 6);
    expect(await bot.say('/han')).toMatch(/Chưa trả: <b>600.000đ<[^]*100.000đ, kỳ 05\/12–04\/01/);
    await bot.press(`han:paid:${toExcelSerial({ y: 2027, m: 1, d: 4 })}:hsbc`);
    expect(await bot.say('/han')).toMatch(/Chưa trả: <b>500.000đ<[^]*: 0đ, kỳ 05\/12–04\/01/);
    // Đặt lại số nợ khi khoản đó đã vào kỳ này: số ngân hàng báo có nó rồi.
    await bot.say('/han hsbc nợ 700k');
    expect(await bot.say('/han')).toContain('Chưa trả: <b>700.000đ</b>');
  });

  it('tin gộp cuối tháng nói riêng khoản chưa bút toán', async () => {
    const bot = setup();
    await bot.say('/han hsbc 7 55 ngày');
    bot.unpost('kỳ sau', [2026, 12, 8], 400_000);
    at(2026, 12, 28);
    const [text] = await bot.cron();
    expect(text).toContain('Chưa gồm 400.000đ chưa bút toán');
    expect(text).toMatch(/Tổng +30.000đ/);
  });

  it('khoản đã hoàn tác, hay không thấy trên sheet → không tính gì', async () => {
    const bot = setup();
    await bot.say('/han hsbc 7 55 ngày');
    const before = await bot.say('/han');
    bot.unpost('đúng ngày chốt', [2026, 12, 7], 30_000, 'undone');
    bot.unpost('không có dòng này', [2026, 12, 7], 5_000);
    expect(await bot.say('/han')).toBe(before);
  });
});

describe('nhắc trước hạn khi hạn nằm giữa tháng', () => {
  it('bắt đầu trước hạn 3 ngày, một tin mỗi ngày', async () => {
    const bot = setup();
    at(2026, 12, 10); await bot.say('/han hsbc 7 22');
    at(2026, 12, 18, 23); expect(await bot.cron()).toEqual([]);
    at(2026, 12, 19); expect(await bot.cron()).toEqual([expect.stringContaining('(còn 3 ngày)')]);
    expect(await bot.cron()).toEqual([]);
  });
  it('chốt sát hạn: đợi qua ngày chốt rồi mới nhắc', async () => {
    const bot = setup();
    at(2026, 12, 10); await bot.say('/han hsbc 20 22');
    at(2026, 12, 20); expect(await bot.cron()).toEqual([]);
    at(2026, 12, 21); expect(await bot.cron()).toHaveLength(1);
  });
});

describe('kỳ sao kê', () => {
  const show = (cutoff: number, rule: DueRule, y: number, m: number, d: number) => {
    const s = nextStatement(cutoff, rule, { y, m, d });
    return [s.first, s.last, s.due].map((n) => Object.values(fromExcelSerial(n)).join('-'));
  };
  it('hạn trả cố định nằm ở tháng sau ngày chốt, qua năm mới', () =>
    expect(show(24, { dueDay: 10 }, 2026, 12, 25)).toEqual(['2026-11-25', '2026-12-24', '2027-1-10']));
  it('đúng ngày hạn vẫn là kỳ này, hôm sau sang kỳ mới', () => {
    expect(show(7, { dueDay: 22 }, 2026, 12, 22)[2]).toBe('2026-12-22');
    expect(show(7, { dueDay: 22 }, 2026, 12, 23)).toEqual(['2026-12-8', '2027-1-7', '2027-1-22']);
  });
  it('miễn lãi 55 ngày: 25 ngày sau ngày chốt, ngày hạn đổi theo tháng', () => {
    expect(show(7, { freeDays: 55 }, 2027, 1, 1)[2]).toBe('2027-1-1');
    expect(show(7, { freeDays: 55 }, 2027, 1, 2)).toEqual(['2026-12-8', '2027-1-7', '2027-2-1']);
    expect(show(7, { freeDays: 55 }, 2027, 2, 2)[2]).toBe('2027-3-4');
  });
  it('ngày 31 ở tháng ngắn là ngày cuối tháng', () =>
    expect(show(31, { dueDay: 15 }, 2027, 3, 1)).toEqual(['2027-2-1', '2027-2-28', '2027-3-15']));
});
