// @ts-expect-error dự án không cài @types/node; vitest chạy trên Node nên có sẵn module này
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../src/env';
import worker from '../src/index';
import { toExcelSerial } from '../src/parse/date';
import { d1Of } from './d1';

/** Tin `/quy`, nút và cron đi vào → bot nhắn gì. D1 là SQLite thật trong bộ nhớ; Graph và Telegram giả. */
type Item = [description: string, day: number | null, amount: number];
interface Month { spend: Item[]; income?: Item[]; saving?: Item[]; badTotal?: boolean }

const HEAD = ['Mô tả', 'Ngày', 'số tiền'];
const sum = (items: Item[] = []) => items.reduce((n, i) => n + i[2], 0);

function sheetOf(m: number, month: Month) {
  const table = (title: string, items: Item[] = []) => [
    [title, '', ''], HEAD,
    ...items.map(([t, d, a]) => [t, d ? toExcelSerial({ y: 2026, m, d }) : '', a]),
    ['Tổng cộng', '', sum(items)],
  ];
  const left = table('Ăn ngoài', month.spend);
  const right = [...table('Thu nhập', month.income), ...table('Tiết kiệm', month.saving)];
  const totals = [
    ['Ăn ngoài', sum(month.spend)], ['Tổng chi', sum(month.spend) + (month.badTotal ? 5 : 0)],
    ['Thu nhập', sum(month.income)], ['Tiết kiệm', sum(month.saving)],
  ];
  return Array.from({ length: Math.max(left.length, right.length, 4) }, (_, i) => [
    ...(left[i] ?? ['', '', '']), '', '', '', '', '', ...(right[i] ?? ['', '', '']), '', ...(totals[i] ?? ['', '']), '',
  ]);
}

/** Ngày nào trong tháng 12 cũng có một khoản, để không ngày nào bị coi là trống. */
const daily = (from: number, to: number, skip: number[] = []): Item[] =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i).filter((d) => !skip.includes(d))
    .map((d) => ['ăn trưa', d, 10_000]);

function setup(months: Record<number, Month>) {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`CREATE TABLE outbox (id INTEGER PRIMARY KEY, chat_id, payload_json, attempts DEFAULT 0, last_error, created_at);
    CREATE TABLE ms_token (id, refresh_token, access_token, expires_at);
    INSERT INTO ms_token VALUES (1, 'R', 'A', 9e15)`);
  const state = { graphDown: false, telegramDown: false, reads: [] as string[] };
  const sent: { chat: number; text: string; button?: string }[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    if (url.includes('api.telegram.org')) {
      if (state.telegramDown) return new Response('lỗi', { status: 502 });
      const body = JSON.parse(init.body as string);
      if (url.endsWith('/answerCallbackQuery')) { sent.push({ chat: 0, text: body.text }); return Response.json({}); }
      if (!url.endsWith('/sendMessage')) return Response.json({});
      sent.push({
        chat: body.chat_id, text: body.text, button: body.reply_markup?.inline_keyboard[0][0].callback_data,
      });
      return Response.json({ result: { message_id: 1 } });
    }
    if (state.graphDown) return new Response('lỗi', { status: 400 });
    const m = Number(/Tháng (\d+)/.exec(decodeURIComponent(url))![1]);
    state.reads.push(`T${m}`);
    const values = sheetOf(m, months[m] ?? { spend: [] });
    return Response.json({ address: `S!A1:O${values.length}`, values });
  }));
  const env = {
    DB: d1Of(sqlite), MS_CLIENT_ID: 'C', TELEGRAM_BOT_TOKEN: 'B', TELEGRAM_SECRET: 'S',
    ALLOWED_CHAT_ID: '1,2', DRIVE_ITEM_ID: 'FILE26',
  } as Env;
  const post = async (update: unknown) => {
    sent.length = 0;
    await worker.fetch(new Request('https://w.example/', {
      method: 'POST', headers: { 'x-telegram-bot-api-secret-token': 'S' }, body: JSON.stringify(update),
    }), env);
    return sent.at(-1)!.text;
  };
  return {
    state, sent, months, sqlite,
    say: (text: string, from = 1) => post({ message: { chat: { id: from }, from: { id: from }, text, date: 0 } }),
    press: (data: string) => post({ callback_query: { id: 'CB', from: { id: 1 }, data, message: { chat: { id: 1 }, message_id: 1 } } }),
    cron: async () => {
      sent.length = 0;
      await worker.scheduled({ scheduledTime: Date.now() } as ScheduledController, env);
      return sent.filter((s) => s.text.includes('Kiểm quỹ'));
    },
  };
}

/** Giờ VN, tháng 12/2026. Ngày 20 và 27 là Chủ nhật. */
const at = (d: number, h = 20, m = 12) => vi.setSystemTime(Date.UTC(2026, m - 1, d, h - 7));
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  at(20);
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('nhập số dư', () => {
  it('lần đầu là mốc', async () => {
    const reply = await setup({}).say('/quy timo 5tr2 mb 1tr zalo 300k');
    expect(reply).toContain('Đã lưu mốc kiểm quỹ 20/12');
    expect(reply).toMatch(/Timo +5\.200\.000đ\nMBBank +1\.000\.000đ\nZaloPay +300\.000đ\nTổng +6\.500\.000đ/);
  });

  it.each(['/quy 5tr2 1.000.000 300', '/quy zalo: 300k, MBBank 1tr Timo 5.200.000đ', '/quy\nzalopay 300k\ntimo 5tr2\nmb 1tr'])(
    '%s → cùng một kết quả', async (text) =>
      expect(await setup({}).say(text)).toMatch(/Timo +5\.200\.000đ\nMBBank +1\.000\.000đ\nZaloPay +300\.000đ/));

  it('số dư bằng 0 được nhận', async () =>
    expect(await setup({}).say('/quy 0 1tr 0đ')).toMatch(/Timo +0đ\nMBBank +1\.000\.000đ\nZaloPay +0đ/));

  it.each([
    ['/quy timo 5tr mb 1tr', 'Còn thiếu số dư ZaloPay'], ['/quy 5tr 1tr', 'Cần đủ ba số dư'],
    ['/quy timo 5tr mb 1tr zalo 3000', 'ZaloPay chưa rõ là nghìn hay đồng'],
    ['/quy timo 5tr timo 1tr zalo 3k', 'Timo có hai số dư'], ['/quy timo mb 1tr zalo 3k', 'Không đọc được số dư Timo'],
    ['/quy timo 5tr acb 1tr zalo 3k', 'Không hiểu'],
  ])('%s → %s, không lưu', async (text, why) => {
    const bot = setup({});
    expect(await bot.say(text)).toContain(why);
    expect(bot.sent[0]!.text).toContain('Chưa lưu gì');
    expect(await bot.say('/quy 1tr 1tr 1tr')).toContain('Đã lưu mốc');
  });

  it('/quy không kèm gì → cách nhập', async () =>
    expect(await setup({}).say('/quy')).toContain('/quy timo 5tr2'));

  it('OneDrive lỗi → nói rõ chưa lưu, và đúng là chưa lưu', async () => {
    const bot = setup({});
    bot.state.graphDown = true;
    expect(await bot.say('/quy 1tr 1tr 1tr')).toContain('số dư chưa được lưu');
    bot.state.graphDown = false;
    expect(await bot.say('/quy 1tr 1tr 1tr')).toContain('Đã lưu mốc');
  });
});

describe('so với sổ', () => {
  /** Mốc 10 triệu ngày 20, rồi kiểm ngày 27 với tổng `total`. */
  async function week(bot: ReturnType<typeof setup>, total: string) {
    at(20); await bot.say('/quy 10tr 0 0');
    at(27);
    return bot.say(`/quy ${total} 0 0`);
  }

  it('khớp: cộng thu nhập, trừ chi trả ngay và tiết kiệm, không trừ khoản quẹt thẻ', async () => {
    const bot = setup({ 12: {
      spend: [...daily(1, 26), ['[hsbc] siêu thị', 22, 900_000]],
      income: [['lương', 25, 2_000_000], ['lương cũ', 5, 7_000_000]], saving: [['gửi', 26, 500_000]],
    } });
    // Ngày 21–26: 6 bữa trưa = 60k.
    const reply = await week(bot, '11.440.000');
    expect(reply).toContain('Kiểm quỹ 20/12 đến 27/12');
    expect(reply).toContain('Khớp sổ');
    expect(reply).toMatch(/Thu nhập +\+2\.000\.000đ\nChi trả ngay +-60\.000đ\nĐầu tư, tiết kiệm +-500\.000đ\nPhải còn +11\.440\.000đ/);
    expect(reply).toContain('Chưa biết đã trả Thẻ HSBC chưa');
    expect(bot.sent[0]!.button).toBeUndefined();
  });

  it('khoản cùng ngày với lần kiểm trước: đã có lúc kiểm thì thôi, ghi thêm sau thì tính', async () => {
    const bot = setup({ 12: { spend: daily(1, 27) } });
    at(20); await bot.say('/quy 10tr 0 0');
    bot.months[12]!.spend.push(['cà phê khuya', 20, 40_000]);
    at(27);
    expect(await bot.say('/quy 9.890.000 0 0')).toContain('Khớp sổ'); // 7 bữa trưa + 40k
  });

  it('ghi bù khoản trước lần kiểm trước không làm lệch kỳ này', async () => {
    const bot = setup({ 12: { spend: daily(1, 27) } });
    at(20); await bot.say('/quy 10tr 0 0');
    bot.months[12]!.spend.push(['quên ghi', 18, 500_000]);
    at(27);
    expect(await bot.say('/quy 9.930.000 0 0')).toContain('Khớp sổ');
  });

  it('chuyển tiền giữa ba tài khoản không làm lệch', async () => {
    const bot = setup({ 12: { spend: daily(1, 27) } });
    at(20); await bot.say('/quy 10tr 0 0');
    at(27);
    expect(await bot.say('/quy 4.930.000 3tr 2tr')).toContain('Khớp sổ');
  });

  it('thiếu tiền: chỉ ra ngày trống và khoản tuần nào cũng có mà tuần này không', async () => {
    const wed: Item[] = [2, 9, 16].map((d) => ['Gửi xe tháng', d, 100_000]);
    const bot = setup({ 12: { spend: [...daily(1, 27, [24]), ...wed] } });
    const reply = await week(bot, '9.820.000'); // sổ: 9.940.000
    expect(reply).toContain('Lệch 120.000đ</b>: tiền thật ít hơn sổ');
    expect(reply).toContain('• thứ Năm 24/12: chưa ghi khoản chi nào, thường có ăn trưa (khoảng 10.000đ)');
    expect(reply).toContain('• thứ Tư 23/12: thường có Gửi xe tháng (khoảng 100.000đ)');
    expect(reply.match(/•/g)).toHaveLength(2);
  });

  it('thiếu đúng bằng một khoản gắn nhãn thẻ → có thể đã trả ngay', async () => {
    const bot = setup({ 12: { spend: [...daily(1, 27), ['[vpb] giày', 23, 700_000]] } });
    expect(await week(bot, '9.230.000')).toContain(
      '• thứ Tư 23/12: giày 700.000đ, đúng bằng số lệch. Đang ghi là Thẻ VPBank, có thể đã trả ngay');
  });

  it('thừa tiền: khoản ghi trùng, khoản quên nhãn thẻ, tiền tiết kiệm còn trong tài khoản', async () => {
    const twice: Item[] = [['vé <xe>', 22, 80_000], ['vé <xe>', 22, 80_000]];
    const a = setup({ 12: { spend: [...daily(1, 27), ...twice] } });
    const reply = await week(a, '9.850.000');
    expect(reply).toContain('Lệch 80.000đ</b>: tiền thật nhiều hơn sổ');
    expect(reply).toContain('vé &lt;xe&gt; 80.000đ, đúng bằng số lệch. Có 2 dòng giống hệt');
    const b = setup({ 12: { spend: [...daily(1, 27), ['áo', 22, 300_000]], saving: [['gửi', 24, 300_000]] } });
    const both = await week(b, '9.630.000');
    expect(both).toContain('áo 300.000đ, đúng bằng số lệch. Có thể trả bằng thẻ');
    expect(both).toContain('gửi 300.000đ, đúng bằng số lệch. Tiền này có thể vẫn nằm trong ba tài khoản');
  });

  it('không có gì nổi bật thì nói thẳng', async () => {
    const bot = setup({ 12: { spend: daily(1, 27) } });
    expect(await week(bot, '9.900.000')).toContain('Không có ngày nào nổi bật');
  });

  it('khoản thiếu ngày và bảng tổng hợp không khớp thì báo', async () => {
    const bot = setup({ 12: { spend: [...daily(1, 27), ['?', null, 9_000]], badTotal: true } });
    const reply = await week(bot, '9.930.000');
    expect(reply).toContain('Chưa tính 9.000đ của các khoản thiếu ngày');
    expect(reply).toContain('Tháng 12: cộng từng khoản không ra đúng bảng tổng hợp');
  });

  it('kỳ vắt qua hai tháng đọc cả hai sheet', async () => {
    const bot = setup({ 10: { spend: [] }, 11: { spend: daily(29, 30) }, 12: { spend: daily(1, 6) } });
    at(29, 20, 11); await bot.say('/quy 10tr 0 0');
    at(6);
    expect(await bot.say('/quy 9.930.000 0 0')).toContain('Khớp sổ');
  });

  it('nhập lại trong ngày là sửa, vẫn so với lần kiểm trước đó', async () => {
    const bot = setup({ 12: { spend: daily(1, 27) } });
    expect(await week(bot, '99tr')).toContain('Lệch');
    expect(await bot.say('/quy 9.930.000 0 0')).toContain('Kiểm quỹ 20/12 đến 27/12');
    expect(bot.sent[0]!.text).toContain('Khớp sổ');
  });

  it('khoản thu nhập đang chờ vào Excel vẫn được tính', async () => {
    const bot = setup({ 12: { spend: daily(1, 27) } });
    at(20); await bot.say('/quy 10tr 0 0');
    at(27);
    bot.sqlite.prepare('INSERT INTO outbox (chat_id, payload_json, attempts, created_at) VALUES (1, ?, 0, 0)').run(JSON.stringify({
      entryId: 'w-1', category: 'income', description: 'thưởng', date: { y: 2026, m: 12, d: 26 }, amount: 1_000_000, source: null,
    }));
    bot.state.graphDown = false;
    expect(await bot.say('/quy 10.930.000 0 0')).toContain('Khớp sổ');
  });
});

describe('trả thẻ và ví trả sau', () => {
  const months = () => ({ 12: { spend: [...daily(1, 27), ['[hsbc] tủ lạnh', 15, 3_000_000] as Item, ['[hsbc] sách', 26, 200_000] as Item] } });

  it('bấm Đã trả hết trong tuần → trừ đúng số vừa trả', async () => {
    const bot = setup(months());
    await bot.say('/han hsbc 7 22');
    await bot.say('/quy 10tr 0 0');
    at(27);
    await bot.press(`han:paid:${toExcelSerial({ y: 2026, m: 12, d: 25 })}`);
    const reply = await bot.say('/quy 6.930.000 0 0');
    expect(reply).toMatch(/Trả thẻ, ví trả sau +-3\.000\.000đ/);
    expect(reply).toContain('Khớp sổ');
  });

  it('trả rồi mà quên bấm → gợi ý, bấm xong Tính lại thì khớp', async () => {
    const bot = setup(months());
    await bot.say('/han hsbc 7 22');
    await bot.say('/quy 10tr 0 0');
    at(27);
    const reply = await bot.say('/quy 6.730.000 0 0');
    expect(reply).toContain('Lệch 3.200.000đ');
    expect(reply).toContain('Sổ đang ghi chưa trả: Thẻ HSBC 3.200.000đ');
    const { button } = bot.sent[0]!;
    await bot.press(`han:paid:${toExcelSerial({ y: 2026, m: 12, d: 27 })}`);
    expect(await bot.press(button!)).toContain('Khớp sổ');
  });

  it('ghi bù rồi bấm Tính lại → hết lệch, và tuần sau không tính khoản đó lần nữa', async () => {
    const bot = setup({ 12: { spend: daily(1, 31) } });
    await bot.say('/quy 10tr 0 0');
    at(27);
    await bot.say('/quy 9.810.000 0 0');
    const { button } = bot.sent[0]!;
    bot.months[12]!.spend.push(['quà', 27, 120_000]);
    expect(await bot.press(button!)).toContain('Khớp sổ');
    at(30);
    expect(await bot.press(button!)).toContain('Số dư này đã cũ');
    expect(await bot.say('/quy 9.780.000 0 0')).toContain('Khớp sổ');
  });
});

describe('nhắc hằng tuần', () => {
  it('chưa dùng /quy lần nào → không nhắc', async () => {
    at(27); expect(await setup({}).cron()).toEqual([]);
  });

  it('20 giờ Chủ nhật, một tin, về tài khoản đã nhập; /quy tat thì thôi', async () => {
    const bot = setup({});
    await bot.say('/quy 1tr 1tr 1tr', 2);
    expect(await bot.cron()).toEqual([]); // hôm nay đã kiểm
    at(26); expect(await bot.cron()).toEqual([]);
    at(27, 19); expect(await bot.cron()).toEqual([]);
    at(27); expect(await bot.cron()).toMatchObject([{ chat: 2 }]);
    expect(await bot.cron()).toEqual([]);
    expect(await bot.say('/quy tắt')).toContain('Đã tắt nhắc');
    at(3, 20, 13); expect(await bot.cron()).toEqual([]);
  });

  it('Telegram lỗi → lượt sau nhắc lại', async () => {
    const bot = setup({});
    await bot.say('/quy 1tr 1tr 1tr');
    at(27);
    bot.state.telegramDown = true; await bot.cron();
    bot.state.telegramDown = false;
    expect(await bot.cron()).toHaveLength(1);
  });
});
