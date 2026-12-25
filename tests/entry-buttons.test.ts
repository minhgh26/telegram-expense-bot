// @ts-expect-error repo không cài @types/node; vitest chạy trên Node nên module có thật
import { readFileSync, readdirSync } from 'node:fs';
// @ts-expect-error repo không cài @types/node; vitest chạy trên Node nên module có thật
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../src/env';
import worker from '../src/index';
import { toExcelSerial } from '../src/parse/date';

/**
 * Ba nút dưới tin ✅, đi từ update Telegram tới dòng trong Excel. D1 là SQLite thật chạy
 * đúng các file migration; Excel giả nhớ trạng thái từng bảng nên kiểm được dòng cuối cùng.
 */
const CHAT = 111;
const NOW = Date.UTC(2026, 7, 10, 5, 0); // 12:00 ngày 10/08/2026 giờ VN
const TODAY = toExcelSerial({ y: 2026, m: 8, d: 10 });

function sqliteD1(): D1Database {
  const db = new DatabaseSync(':memory:');
  for (const f of readdirSync('migrations').sort()) db.exec(readFileSync(`migrations/${f}`, 'utf8'));
  db.prepare('INSERT INTO ms_token VALUES (1, ?, ?, ?)').run('R', 'AT', NOW + 3_600_000);
  const bound = (sql: string, args: any[]) => ({
    first: async () => db.prepare(sql).get(...args) ?? null,
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
    all: async () => ({ results: db.prepare(sql).all(...args) }),
  });
  return {
    prepare: (sql: string) => ({ ...bound(sql, []), bind: (...a: unknown[]) => bound(sql, a) }),
  } as unknown as D1Database;
}

interface Call { method: string; body: Record<string, any> }
type Row = [unknown, unknown, unknown];

function setup() {
  const tables: Record<string, Row[]> = {};
  const calls: Call[] = [];
  /** Lệnh Graph `METHOD url` khớp mẫu này trả 500. */
  const fail: { on: RegExp | null } = { on: null };
  let messageId = 100;
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });

  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(init.body as string) : {};
    if (url.startsWith('https://api.telegram.org/')) {
      calls.push({ method: url.split('/').pop()!, body });
      return json({ ok: true, result: { message_id: ++messageId } });
    }
    if (fail.on?.test(`${method} ${url}`)) return json({ error: 'boom' }, 500);
    if (url.includes('/usedRange(')) {
      // Bảng tổng hợp cố định; khối A:C là food_8 để tổng "Hôm nay" chạy theo.
      const blank = ['', '', ''];
      const summary: [string, number][] = [
        ['Ăn uống sinh hoạt', 1_000_000], ['Phương tiện di chuyển', 300_000],
        ['Tổng chi', 5_000_000], ['Thu nhập', 0],
      ];
      const food = tables.food_8 ?? [];
      const n = Math.max(food.length, summary.length);
      return json({
        address: 'Tháng 8!A1:O9',
        values: Array.from({ length: n }, (_, i) => [
          ...(food[i] ?? blank), '', ...blank, '', ...blank, '', ...(summary[i] ?? ['', '']), '',
        ]),
      });
    }
    if (url.includes("/range(address='")) return json({ address: 'Note!A1:Z50', values: [] });

    const name = /tables\/([^/]+)/.exec(url)![1]!;
    const rows = (tables[name] ??= []);
    const at = Number(/itemAt\(index=(\d+)\)/.exec(url)?.[1]);
    if (url.endsWith('/rows/add')) {
      rows.push(body.values[0].map((v: unknown) => v ?? ''));
      return json({ index: rows.length - 1 });
    }
    if (url.endsWith('/sort/apply')) {
      rows.sort((a, b) => (Number(a[1]) || Infinity) - (Number(b[1]) || Infinity) || 0);
      return json({});
    }
    if (url.includes('/dataBodyRange')) return json({ values: rows });
    if (method === 'DELETE') { rows.splice(at, 1); return new Response(null, { status: 204 }); }
    if (method === 'PATCH' && body.values) {
      rows[at] = rows[at]!.map((old, i) => body.values[0][i] ?? old) as Row;
    }
    return json({});
  }));

  const env: Env = {
    DB: sqliteD1(), MS_CLIENT_ID: 'CID', DRIVE_ITEM_ID: 'X',
    TELEGRAM_BOT_TOKEN: 'BOT', TELEGRAM_SECRET: 'S', ALLOWED_CHAT_ID: String(CHAT),
  };
  const post = (update: unknown) => worker.fetch(new Request('https://w.example/', {
    method: 'POST', headers: { 'x-telegram-bot-api-secret-token': 'S' },
    body: JSON.stringify(update),
  }), env);
  const say = (text: string) =>
    post({ message: { chat: { id: CHAT }, from: { id: CHAT }, text, date: 0 } });

  /** Nút đang hiện trên màn hình: bộ nút gần nhất bot gửi hoặc gắn. */
  const buttons = (): { text: string; callback_data: string }[] => {
    const last = calls.filter((c) => c.method !== 'answerCallbackQuery').at(-1);
    return last?.body.reply_markup?.inline_keyboard?.flat() ?? [];
  };
  const dataOf = (label: string): string => {
    const b = calls.flatMap((c) => c.body.reply_markup?.inline_keyboard?.flat() ?? [])
      .filter((x: { text: string }) => x.text.includes(label)).at(-1);
    if (!b) throw new Error(`không có nút "${label}"`);
    return b.callback_data;
  };
  const pressData = (data: string) => post({
    callback_query: {
      id: 'CB', from: { id: CHAT }, data, message: { chat: { id: CHAT }, message_id: 999 },
    },
  });
  const press = (label: string) => pressData(dataOf(label));

  const filled = (t: string) => (tables[t] ?? []).filter((r) => r[0] !== '');
  const texts = () => calls.filter((c) => c.body.text && c.method !== 'answerCallbackQuery')
    .map((c) => String(c.body.text));
  const toast = () => calls.filter((c) => c.method === 'answerCallbackQuery').at(-1)?.body.text;
  return { tables, calls, fail, say, press, pressData, dataOf, buttons, filled, texts, toast };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('nút dưới tin ✅', () => {
  it('ghi xong thì hiện đủ ba nút, callback_data không quá 64 byte', async () => {
    const t = setup();
    await t.say('/food phở 50k');
    expect(t.buttons().map((b) => b.text)).toEqual(['↩️ Hoàn tác', '🏷 Đổi nhóm', '✏️ Sửa tiền']);
    await t.press('Đổi nhóm');
    for (const b of t.buttons()) expect(b.callback_data.length).toBeLessThanOrEqual(64);
  });
});

describe('Hoàn tác', () => {
  it('xoá đúng khoản của tin đó, kể cả khi không phải khoản gần nhất', async () => {
    const t = setup();
    await t.say('/food phở 50k');
    const undoPho = t.dataOf('Hoàn tác');
    await t.say('/food cafe 30k');
    await t.pressData(undoPho);

    expect(t.filled('food_8')).toEqual([['cafe', TODAY, 30_000]]);
    expect(t.texts().at(-1)).toBe('↩️ Đã hoàn tác: phở · 50.000đ → Ăn uống sinh hoạt');
    // /undo vẫn là của khoản cafe.
    await t.say('/undo');
    expect(t.filled('food_8')).toEqual([]);
  });

  it('bấm hai lần: lần sau không xoá khoản giống hệt', async () => {
    const t = setup();
    await t.say('/food phở 50k');
    await t.say('/food phở 50k');
    await t.press('Hoàn tác');
    await t.press('Hoàn tác');
    expect(t.filled('food_8')).toHaveLength(1);
    expect(t.toast()).toContain('đã hoàn tác');
  });

  it('/undo rồi bấm nút của chính khoản đó: không xoá thêm', async () => {
    const t = setup();
    await t.say('/food phở 50k');
    await t.say('/food phở 50k');
    await t.say('/undo');
    await t.press('Hoàn tác');
    expect(t.filled('food_8')).toHaveLength(1);
  });

  it('dòng đã bị sửa tay trong Excel: không xoá gì, báo không thấy', async () => {
    const t = setup();
    await t.say('/food phở 50k');
    t.tables.food_8!.find((r) => r[0] === 'phở')![2] = 55_000;
    await t.press('Hoàn tác');
    expect(t.filled('food_8')).toHaveLength(1);
    expect(t.texts().at(-1)).toContain('Không thấy dòng nào khớp');
  });

  it('OneDrive lỗi khi đọc: báo chưa sửa, bấm lại sau thì được', async () => {
    const t = setup();
    await t.say('/food phở 50k');
    t.fail.on = /dataBodyRange/;
    await t.press('Hoàn tác');
    expect(t.texts().at(-1)).toContain('chưa sửa khoản');
    t.fail.on = null;
    await t.press('Hoàn tác');
    expect(t.filled('food_8')).toEqual([]);
  });
});

describe('Sửa tiền', () => {
  it('nhắn 45k: sửa đúng ô tiền, tin ✅ và /undo đi theo', async () => {
    const t = setup();
    await t.say('/food phở 50k spl');
    await t.press('Sửa tiền');
    await t.say('45k');

    expect(t.filled('food_8')).toEqual([['[spl] phở', TODAY, 45_000]]);
    const edited = t.calls.filter((c) => c.method === 'editMessageText').at(-1)!;
    expect(edited.body.text).toContain('✅ phở · 45.000đ');
    expect(edited.body.text).toContain('🛍️ SPayLater');
    expect(edited.body.text).toMatch(/Ăn uống sinh hoạt \(T8\)\s+995\.000đ/);
    expect(edited.body.text).toMatch(/Hôm nay\s+45\.000đ/);
    expect(edited.body.reply_markup.inline_keyboard[0]).toHaveLength(3);
    expect(t.texts().at(-1)).toBe('✏️ Đã sửa phở: 50.000đ → 45.000đ');

    await t.say('/undo');
    expect(t.filled('food_8')).toEqual([]);
  });

  it('số mơ hồ 3000: hỏi lại, chọn 3.000đ', async () => {
    const t = setup();
    await t.say('/food phở 50k');
    await t.press('Sửa tiền');
    await t.say('3000');
    expect(t.filled('food_8')[0]![2]).toBe(50_000);
    await t.press('3.000đ');
    expect(t.filled('food_8')[0]![2]).toBe(3_000);
  });

  it('nhắn chữ không phải số: hỏi lại, số sau đó vẫn được nhận', async () => {
    const t = setup();
    await t.say('/food phở 50k');
    await t.press('Sửa tiền');
    await t.say('bốn lăm');
    expect(t.texts().at(-1)).toContain('Không đọc được số tiền');
    await t.say('45 k');
    expect(t.filled('food_8')[0]![2]).toBe(45_000);
  });

  it('chưa bấm nút, hoặc đã ghi khoản khác: số trần không sửa gì', async () => {
    const t = setup();
    await t.say('/food phở 50k');
    await t.say('45k');
    await t.press('Sửa tiền');
    await t.say('/food cafe 30k');
    await t.say('45k');
    expect(t.filled('food_8').map((r) => r[2])).toEqual([50_000, 30_000]);
    expect(t.texts().at(-1)).toContain('phải bắt đầu bằng một lệnh');
  });
});

describe('Đổi nhóm', () => {
  it('chuyển dòng sang bảng mới, giữ ngày, tiền, nguồn; sửa tiếp được ở nhóm mới', async () => {
    const t = setup();
    await t.say('/food 5/8 grab 50k hsbc');
    await t.press('Đổi nhóm');
    await t.press('Phương tiện di chuyển');

    const row = ['[hsbc] grab', TODAY - 5, 50_000];
    expect(t.filled('food_8')).toEqual([]);
    expect(t.filled('transport_8')).toEqual([row]);
    const edited = t.texts().at(-1)!;
    expect(edited).toContain('→ Phương tiện di chuyển');
    expect(edited).toMatch(/Phương tiện di chuyển \(T8\)\s+350\.000đ/);
    expect(edited).toMatch(/Tổng chi T8\s+5\.000\.000đ/);
    expect(t.buttons()).toHaveLength(3);

    await t.say('/undo');
    expect(t.filled('transport_8')).toEqual([]);
  });

  it('khoản trả sau không có nút Thu nhập; khoản thường thì có, và tổng chi giảm theo', async () => {
    const t = setup();
    await t.say('/food phở 50k hsbc');
    await t.press('Đổi nhóm');
    expect(t.buttons().map((b) => b.text)).not.toContain('Thu nhập');

    await t.say('/food hoàn tiền 50k');
    await t.press('Đổi nhóm');
    await t.press('Thu nhập');
    expect(t.filled('income_8')).toHaveLength(1);
    expect(t.texts().at(-1)).toMatch(/Tổng chi T8\s+4\.950\.000đ/);
  });

  it('không xoá được dòng cũ: khoản nằm ở nhóm mới và bot báo có thể trùng', async () => {
    const t = setup();
    await t.say('/food grab 50k');
    await t.press('Đổi nhóm');
    t.fail.on = /^DELETE/;
    await t.press('Phương tiện di chuyển');
    expect(t.filled('transport_8')).toHaveLength(1);
    expect(t.texts().some((x) => x.includes('chưa chắc đã xoá được dòng cũ'))).toBe(true);
  });

  it('không thêm được dòng mới: khoản cũ còn nguyên', async () => {
    const t = setup();
    await t.say('/food grab 50k');
    await t.press('Đổi nhóm');
    t.fail.on = /rows\/add/;
    await t.press('Phương tiện di chuyển');
    expect(t.filled('food_8')).toHaveLength(1);
    expect(t.texts().at(-1)).toContain('lỗi giữa chừng');
  });

  it('Quay lại: hiện lại ba nút, không đụng Excel', async () => {
    const t = setup();
    await t.say('/food grab 50k');
    await t.press('Đổi nhóm');
    await t.press('Quay lại');
    expect(t.buttons()).toHaveLength(3);
    expect(t.filled('food_8')).toHaveLength(1);
  });
});
