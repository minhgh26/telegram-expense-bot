// @ts-expect-error: dự án không cài @types/node.
import { readFileSync, readdirSync } from 'node:fs';
// @ts-expect-error: như trên. SQLite có sẵn trong Node.
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../src/env';
import { diffRows } from '../src/graph/diff';
import { type BookRow, addRow, bookRows, removeRow } from '../src/graph/month';
import { toExcelSerial } from '../src/parse/date';
import { d1Of } from './d1';

/**
 * Bản chép của Excel trong D1 (docs/adr/0006): các lệnh xem không chờ OneDrive, và chỗ người dùng sửa
 * tay trong Excel được báo. Excel giả giữ từng bảng, dấu nội dung (`cTag`) đổi mỗi khi file đổi.
 */
const CHAT = 111;
const NOW = Date.UTC(2026, 7, 10, 5, 0);
const day = (d: number) => toExcelSerial({ y: 2026, m: 8, d });
const HEAD = ['Mô tả', 'Ngày', 'số tiền'];
const MINUTE = 60_000;

let worker: typeof import('../src/index').default;

function setup() {
  const sqlite = new DatabaseSync(':memory:');
  for (const f of readdirSync('migrations').sort()) {
    // Trên cloud không chạy được migration: bot phải tự tạo các bảng này.
    if (!/^001[123]/.test(f)) sqlite.exec(readFileSync(`migrations/${f}`, 'utf8'));
  }
  sqlite.prepare('INSERT INTO ms_token VALUES (1, ?, ?, ?)').run('R', 'AT', NOW + 365 * 86_400_000);
  const queries: { sql: string; args: unknown[] }[] = [];
  const env = {
    DB: d1Of(sqlite, { queries }), MS_CLIENT_ID: 'CID', DRIVE_ITEM_ID: 'X',
    TELEGRAM_BOT_TOKEN: 'BOT', TELEGRAM_SECRET: 'S', ALLOWED_CHAT_ID: String(CHAT),
  } as Env;

  const tables: Record<string, unknown[][]> = {
    food_8: [['cơm', day(9), 30_000]], other_8: [], income_8: [['lương', day(5), 1_000_000]],
  };
  const state = { down: false, tag: 1, stale: null as unknown[][] | null };
  const graph: string[] = [];
  const sent: string[] = [];
  let messageId = 100;
  let keyboard: any[] = [];
  let withButtons = 0;
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });
  const sum = (t: string) => (tables[t] ?? []).reduce((n, r) => n + (Number(r[2]) || 0), 0);
  const sheetOf = (m: string) => {
    const t = (name: string) => tables[`${name}_${m}`] ?? [];
    const left = [['Ăn uống sinh hoạt', '', ''], HEAD, ...t('food'), ['Linh tinh', '', ''], HEAD, ...t('other')];
    const mid = [['Thu nhập', '', ''], HEAD, ...t('income')];
    const right: [string, number][] = [
      ['Ăn uống sinh hoạt', sum(`food_${m}`)], ['Linh tinh', sum(`other_${m}`)],
      ['Tổng chi', sum(`food_${m}`) + sum(`other_${m}`)], ['Thu nhập', sum(`income_${m}`)],
    ];
    return Array.from({ length: Math.max(left.length, mid.length, right.length) }, (_, i) => [
      ...(left[i] ?? ['', '', '']), '', ...['', '', ''], '', ...(mid[i] ?? ['', '', '']), '', ...(right[i] ?? ['', '']), '',
    ]);
  };

  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(init.body as string) : {};
    const method = init?.method ?? 'GET';
    if (url.includes('api.telegram.org')) {
      if (body.text) sent.push(body.text);
      const id = body.message_id ?? ++messageId;
      if (body.reply_markup) { keyboard = body.reply_markup.inline_keyboard.flat(); withButtons = id; }
      return json({ ok: true, result: { message_id: id } });
    }
    const path = decodeURIComponent(url.split('/workbook/')[1] ?? url.split('/items/')[1]!);
    graph.push(path);
    if (state.down) return json({ error: 'bận' }, 503);
    if (path.includes('$select=cTag')) return json({ cTag: `T${state.tag}` });
    if (path === 'createSession') return json({ id: 'PHIEN' }, 201);
    if (path === 'closeSession') return new Response(null, { status: 204 });
    if (path.includes('/usedRange')) {
      const m = /Tháng (\d+)/.exec(path)![1]!;
      if (Number(m) > 10) return json({ error: { code: 'ItemNotFound' } }, 404);
      return json({ address: `Tháng ${m}!A1:O9`, values: (m === '8' && state.stale) || sheetOf(m) });
    }
    if (path.includes('/range(address=')) return json({ address: 'Note!A1:Z50', values: [] });
    const rows = (tables[/^tables\/([^/]+)/.exec(path)![1]!] ??= []);
    const at = Number(/index=(\d+)/.exec(path)?.[1]);
    if (path.includes('/dataBodyRange')) return json({ values: rows });
    if (method !== 'GET') state.tag += 1;
    if (path.endsWith('/rows/add')) {
      rows.push(body.values[0].map((v: unknown) => v ?? ''));
      return json({ index: rows.length - 1 });
    }
    if (path.endsWith('/sort/apply')) {
      rows.sort((a, b) => (Number(a[1]) || Infinity) - (Number(b[1]) || Infinity) || 0);
      return json({});
    }
    if (method === 'DELETE') { rows.splice(at, 1); return new Response(null, { status: 204 }); }
    if (body.values) rows[at] = rows[at]!.map((old, i) => body.values[0][i] ?? old);
    return json({});
  }));

  const post = async (update: unknown) => {
    vi.setSystemTime(Date.now() + 1000);
    await worker.fetch(new Request('https://w.example/', {
      method: 'POST', headers: { 'x-telegram-bot-api-secret-token': 'S' }, body: JSON.stringify(update),
    }), env);
  };
  const t = {
    env, sqlite, state, graph, sent, tables, queries, sheetOf,
    say: (text: string) => post({ message: { chat: { id: CHAT }, from: { id: CHAT }, text, date: 0 } }),
    press: async (label: string) => {
      const b = keyboard.find((x) => x.text.includes(label));
      await post({ callback_query: { id: 'CB', from: { id: CHAT }, data: b.callback_data, message: { chat: { id: CHAT }, message_id: withButtons } } });
    },
    minutes: async (n: number) => {
      for (let i = 0; i < n; i++) {
        vi.setSystemTime(Date.now() + MINUTE);
        await worker.scheduled({ cron: '* * * * *', scheduledTime: Date.now() } as ScheduledController, env);
      }
    },
    /** Người dùng sửa thẳng trong Excel. */
    byHand: (change: (tables: Record<string, unknown[][]>) => void) => { change(tables); state.tag += 1; },
    last: () => sent.at(-1)!,
    reports: () => sent.filter((s) => s.includes('sửa tay:')),
    expenses: () => sqlite.prepare(
      'SELECT category, description, amount FROM expense WHERE month = 8 ORDER BY category, serial, amount, description',
    ).all().map((r: any) => Object.values(r)),
    idOf: (d: string) => (sqlite.prepare('SELECT entry_id FROM expense WHERE description = ?').get(d) as any)?.entry_id,
    events: () => sqlite.prepare("SELECT action FROM entry_event WHERE action LIKE 'excel_%' ORDER BY id")
      .all().map((r: any) => r.action),
  };
  return t;
}

/** Lịch sử và quay lại bản trước như trang web gọi, bỏ qua đăng nhập. */
async function historyOf(t: ReturnType<typeof setup>, id: string) {
  const { entryHistory, versionAt } = await import('../src/history');
  const { revertEntry, whyNotRestore } = await import('../src/handlers/edit');
  const { acceptEntry } = await import('../src/handlers/write');
  const e = (await entryHistory(t.env.DB, id))!;
  return {
    ...e,
    back: async (step: number) => {
      const v = (await versionAt(t.env.DB, id, step))!;
      if (!v.gone) return revertEntry(t.env, v.chatId, id, v.to);
      const blocked = await whyNotRestore(t.env, v.chatId, id, v.gone);
      if (blocked) return { status: 'blocked', text: blocked };
      return acceptEntry(t.env, v.chatId, v.gone.entry, `lay-lai:${v.gone.step}`, id);
    },
  };
}

/** Đã chép xong cả năm và file đứng yên. */
async function synced() {
  const t = setup();
  await t.minutes(12);
  t.graph.length = 0;
  return t;
}

beforeEach(async () => {
  vi.resetModules();
  worker = (await import('../src/index')).default;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('xem số từ D1', () => {
  it('chép xong thì /today, /thang, /nam, /bieudo không gọi OneDrive lần nào, số như đọc từ Excel', async () => {
    const live = setup();
    await live.say('/thang');
    const expected = live.last();
    expect(live.graph.length).toBeGreaterThan(0);

    const t = await synced();
    for (const c of ['/today', '/nam', '/bieudo nam', '/thang']) await t.say(c);
    expect(t.graph).toEqual([]);
    expect(t.last()).toBe(expected);
    expect(t.reports()).toEqual([]);
    expect(t.events()).toEqual([]);
  });

  it('OneDrive lỗi vài phút thì vẫn xem được; lỗi lâu thì không đưa số cũ ra như số mới', async () => {
    const t = await synced();
    t.state.down = true;
    await t.minutes(5);
    await t.say('/thang');
    expect(t.last()).toContain('30.000đ');
    await t.minutes(15);
    await t.say('/thang');
    expect(t.last()).toMatch(/chưa đọc được/);
  });

  it('file đứng yên → mỗi phút đúng một lệnh gọi OneDrive', async () => {
    const t = await synced();
    await t.minutes(5);
    expect(t.graph).toHaveLength(5);
    expect(t.graph.every((p) => p.includes('cTag'))).toBe(true);
  });
});

describe('bot tự đổi Excel', () => {
  it('ghi, sửa tiền, đổi nhóm, hoàn tác: lệnh xem thấy ngay, bảng khoản khớp Excel, không báo nhầm', async () => {
    const t = await synced();
    const month = async () => { t.graph.length = 0; await t.say('/thang'); expect(t.graph).toEqual([]); return t.last(); };

    await t.say('/food phở 50k');
    expect(await month()).toMatch(/Ăn uống sinh hoạt\s+80\.000đ/);
    const id = t.idOf('phở');
    expect(id).toMatch(/^w-/);
    await t.say('/income thưởng 200k');
    expect(await month()).toMatch(/1\.200\.000đ/);

    await t.say('/food bún 40k');
    await t.press('Sửa tiền');
    await t.say('45k');
    expect(await month()).toMatch(/Ăn uống sinh hoạt\s+125\.000đ/);
    await t.press('Đổi nhóm');
    await t.press('Linh tinh');
    expect(await month()).toMatch(/Linh tinh\s+45\.000đ/);
    expect(t.expenses()).toEqual([
      ['food', 'cơm', 30_000], ['food', 'phở', 50_000],
      ['income', 'lương', 1_000_000], ['income', 'thưởng', 200_000], ['other', 'bún', 45_000],
    ]);
    await t.say('/undo');
    expect(t.expenses()).toHaveLength(4);
    expect(await month()).toMatch(/Linh tinh\s+0đ/);

    await t.minutes(30);
    expect(t.reports()).toEqual([]);
    expect(t.idOf('phở')).toBe(id);
    expect(await month()).toMatch(/Ăn uống sinh hoạt\s+80\.000đ/);
  });

  it('quay lại bản trước, đổi cả nhóm lẫn số tiền → bảng khoản khớp Excel, không báo nhầm', async () => {
    const t = await synced();
    await t.say('/food phở 50k');
    const id = t.idOf('phở');
    const { revertEntry, whyNotRestore } = await import('../src/handlers/edit');
    expect((await revertEntry(t.env, CHAT, id, {
      amount: 20_000, category: 'other', description: 'phở', source: null, date: { y: 2026, m: 8, d: 10 },
    })).ok).toBe(true);
    expect(t.expenses()).toContainEqual(['other', 'phở', 20_000]);
    expect(t.idOf('phở')).toBe(id);
    await t.minutes(30);
    expect(t.reports()).toEqual([]);
    expect(t.events()).toEqual([]);
  });

  it('OneDrive trả bản cũ chưa có khoản vừa ghi → khoản không biến mất, không báo nhầm', async () => {
    const t = await synced();
    const before = t.sheetOf('8');
    await t.say('/food phở 50k');
    t.state.stale = before;
    await t.minutes(4);
    await t.say('/thang');
    expect(t.last()).toMatch(/Ăn uống sinh hoạt\s+80\.000đ/);
    t.state.stale = null;
    await t.minutes(20);
    expect(t.reports()).toEqual([]);
    expect(t.expenses()).toHaveLength(3);
  });

  it('bảng khoản bị thiếu một khoản bot đã ghi → tự bổ sung đúng mã, không nói là sửa tay', async () => {
    const t = await synced();
    await t.say('/food phở 50k');
    const id = t.idOf('phở');
    t.sqlite.exec("DELETE FROM expense WHERE description = 'phở'");
    await t.minutes(30);
    expect(t.idOf('phở')).toBe(id);
    expect(t.reports()).toEqual([]);
  });
});

describe('sửa tay trong Excel', () => {
  it('thêm, sửa, xoá: báo một tin sau khi sửa xong, lệnh xem theo số mới trong ít phút', async () => {
    const t = await synced();
    await t.say('/food phở 50k');
    await t.say('/other pin 20k');
    await t.minutes(12);
    const id = t.idOf('phở');
    t.byHand((x) => {
      x.food_8!.find((r) => r[0] === 'phở')![2] = 55_000;
      x.food_8!.push(['chè', day(10), 15_000]);
    });
    await t.minutes(3);
    await t.say('/thang');
    expect(t.last()).toMatch(/Ăn uống sinh hoạt\s+100\.000đ/);
    t.byHand((x) => { x.other_8 = []; });
    await t.minutes(8);
    expect(t.reports()).toEqual([]);
    await t.minutes(15);

    expect(t.reports()).toHaveLength(1);
    const [report] = t.reports();
    expect(report).toMatch(/Thêm 1 dòng<\/b>\n• chè · 15\.000đ · 10\/08 \(Tháng 8\/2026, Ăn uống sinh hoạt\)/);
    expect(report).toContain('• phở · 50.000đ · 10/08: 50.000đ → 55.000đ');
    expect(report).toMatch(/Mất 1 dòng<\/b>\n• pin · 20\.000đ/);
    expect(t.idOf('phở')).toBe(id);
    expect(t.idOf('chè')).toMatch(/^x-/);
    expect(t.events()).toEqual(['excel_added', 'excel_edited', 'excel_removed', 'excel_reported']);

    await t.minutes(30);
    expect(t.reports()).toHaveLength(1);
  });

  it('sửa rồi trả lại như cũ → không báo', async () => {
    const t = await synced();
    t.byHand((x) => { x.food_8![0]![2] = 99_000; });
    await t.minutes(4);
    t.byHand((x) => { x.food_8![0]![2] = 30_000; });
    await t.minutes(20);
    expect(t.events()).toEqual(['excel_edited', 'excel_edited', 'excel_reported']);
    expect(t.reports()).toEqual([]);
  });

  it('chỉ đổi thứ tự dòng → không báo', async () => {
    const t = await synced();
    t.byHand((x) => { x.food_8!.push(['trà', day(1), 5_000]); });
    await t.minutes(30);
    t.byHand((x) => { x.food_8!.reverse(); });
    await t.minutes(30);
    expect(t.reports()).toHaveLength(1);
  });

  it('khoản đang ghi dở mà dòng đã vào Excel → chờ, không coi là sửa tay', async () => {
    const t = await synced();
    const entry = {
      category: 'food', description: 'phở', date: { y: 2026, m: 8, d: 10 }, source: null, amount: 50_000,
      entryId: 'w-do', before: 0, told: true,
    };
    t.sqlite.prepare('INSERT INTO outbox (chat_id, payload_json, attempts, created_at) VALUES (?, ?, 1, ?)')
      .run(CHAT, JSON.stringify(entry), Date.now());
    t.byHand((x) => { x.food_8!.push(['phở', day(10), 50_000]); });
    await t.minutes(20);
    expect(t.events()).toEqual([]);
  });
});

describe('so từng dòng', () => {
  const row = (description: string, amount: number, serial: number | null = 1, category = 'food'): BookRow =>
    ({ category, description, serial, amount });
  const stored = (...rows: BookRow[]) => rows.map((r, i) => ({ entryId: `id${i}`, ...r }));

  it('hai dòng giống hệt, mất một → đúng một dòng mất', () => {
    const d = diffRows(stored(row('gửi xe', 5), row('gửi xe', 5)), [row('gửi xe', 5)]);
    expect(d.removed).toHaveLength(1);
    expect(d.added.length + d.edited.length).toBe(0);
  });
  it('chuyển nhóm là một lần sửa, không phải mất rồi thêm', () => {
    const d = diffRows(stored(row('pin', 20)), [row('pin', 20, 1, 'other')]);
    expect(d.edited).toHaveLength(1);
    expect(d.edited[0]!.quiet).toBe(false);
  });
  it('Excel tự đổi "1/2" thành số → không coi là sửa tay', () => {
    expect(diffRows(stored(row('1/2', 20)), [row('46054', 20)]).edited[0]!.quiet).toBe(true);
  });
  it('hai khoản không liên quan → một mất, một thêm', () => {
    const d = diffRows(stored(row('phở', 50, 1)), [row('trà', 20, 1)]);
    expect([d.edited.length, d.added.length, d.removed.length]).toEqual([0, 1, 1]);
  });
  it('thêm rồi bỏ khoản thu nhập trên sheet chưa có khối I:K', () => {
    const sheet = { address: 'S!A1:C2', values: [['Linh tinh', '', ''], HEAD] as unknown[][] };
    addRow(sheet, 'Thu nhập', ['lương', 5, 100], false);
    expect(bookRows(sheet)).toEqual([row('lương', 100, 5, 'income')]);
    removeRow(sheet, 'Thu nhập', ['lương', 5, 100], false);
    expect(bookRows(sheet)).toEqual([]);
  });
});

describe('sửa tay trong lịch sử từng khoản', () => {
  async function edited(change: (row: unknown[], t: Record<string, unknown[][]>) => void) {
    const t = await synced();
    await t.say('/food phở hsbc 50k');
    const id = t.idOf('[hsbc] phở');
    await t.minutes(8);
    t.byHand((x) => change(x.food_8!.find((r) => r[0] === '[hsbc] phở')!, x));
    await t.minutes(8);
    return { t, id };
  }
  const rows = (t: any) => t.tables.food_8.filter((r: unknown[]) => r[0]);

  it('sửa tay tiền, mô tả, ngày, thẻ → lịch sử hiện đủ; về bản đầu thì dòng Excel trở lại y như cũ, đúng thứ tự ngày', async () => {
    const { t, id } = await edited((r) => { r[2] = 70_000; });
    t.byHand((x) => { const r = x.food_8!.find((v) => v[2] === 70_000)!; r[0] = 'phở bò'; });
    await t.minutes(8);
    t.byHand((x) => { x.food_8!.find((v) => v[2] === 70_000)![1] = day(3); });
    await t.minutes(8);
    const h = await historyOf(t, id);
    expect(h.now).toEqual({ amount: 70_000, category: 'food', description: 'phở bò', source: null, date: { y: 2026, m: 8, d: 3 } });
    expect(h.steps.map((s) => [s.action, s.back ?? false])).toEqual([
      ['excel_edited', false], ['excel_edited', true], ['excel_edited', true], ['written', false], ['received', true],
    ]);
    expect(await h.back(h.steps.at(-1)!.id)).toEqual({ ok: true, text: 'Đã quay lại bản này.' });
    expect(rows(t)).toEqual([['cơm', day(9), 30_000], ['[hsbc] phở', day(10), 50_000]]);
    expect(t.sent.some((s) => s.includes('70.000đ → 50.000đ, phở bò → phở, 03/08 → 10/08, Trả ngay → Thẻ HSBC'))).toBe(true);
    // Bản chép theo kịp: không báo nhầm lần nữa.
    const n = t.reports().length;
    await t.minutes(30);
    expect(t.events().filter((a: string) => a !== 'excel_reported')).toHaveLength(3);
    expect(t.reports().length - n).toBeLessThanOrEqual(1);
    await t.say('/undo');
    expect(rows(t)).toEqual([['cơm', day(9), 30_000]]);
  });

  it('dời tay sang nhóm khác → về bản đầu thì quay lại nhóm cũ, không thừa dòng', async () => {
    const { t, id } = await edited((r, x) => { x.food_8!.splice(x.food_8!.indexOf(r), 1); x.other_8!.push(r); });
    const h = await historyOf(t, id);
    expect(h.now.category).toBe('other');
    expect(await h.back(h.steps.at(-1)!.id)).toMatchObject({ ok: true });
    expect(rows(t)).toEqual([['cơm', day(9), 30_000], ['[hsbc] phở', day(10), 50_000]]);
    expect(t.tables.other_8!.filter((r) => r[0])).toEqual([]);
  });

  it('xoá tay → lấy lại được, một dòng', async () => {
    const { t, id } = await edited((r, x) => { x.food_8!.splice(x.food_8!.indexOf(r), 1); });
    const h = await historyOf(t, id);
    expect(h.status).toBe('removed');
    const step = h.steps.at(-1)!.id;
    expect(await h.back(step)).toMatchObject({ status: 'saved' });
    await t.minutes(2);
    expect(rows(t)).toEqual([['cơm', day(9), 30_000], ['[hsbc] phở', day(10), 50_000]]);
    expect(await historyOf(t, id)).toMatchObject({ status: 'excel', now: { amount: 50_000 } });
  });

  it('nút Sửa tiền dưới tin ✅ vẫn chạy sau khi sửa tay, không trả lại mô tả cũ', async () => {
    const { t } = await edited((r) => { r[0] = '[hsbc] phở bò'; });
    await t.press('Sửa tiền');
    await t.say('60k');
    expect(rows(t)).toEqual([['cơm', day(9), 30_000], ['[hsbc] phở bò', day(10), 60_000]]);
  });

  it('ngày bị sửa sang tháng khác, hoặc mô tả thành công thức → không cho quay lại bản đó', async () => {
    const { t, id } = await edited((r) => { r[1] = toExcelSerial({ y: 2026, m: 7, d: 1 }); });
    let h = await historyOf(t, id);
    expect(h.steps[0]!.action).toBe('excel_edited');
    expect(h.steps.some((s) => s.back)).toBe(false);
    t.byHand((x) => { x.food_8!.find((r) => r[0] === '[hsbc] phở')![1] = day(10); });
    await t.minutes(8);
    t.byHand((x) => { x.food_8!.find((r) => r[0] === '[hsbc] phở')![0] = '=1+1'; });
    await t.minutes(8);
    t.byHand((x) => { x.food_8!.find((r) => r[0] === '=1+1')![0] = 'phở'; });
    await t.minutes(8);
    h = await historyOf(t, id);
    expect(h.steps.filter((s) => s.back).map((s) => s.after!.description)).toEqual(['phở']);
  });

  it('sửa hai ô một lúc → bot tưởng mất dòng, nhưng không cho lấy lại thành hai dòng', async () => {
    const { t, id } = await edited((r) => { r[0] = 'phở bò'; r[2] = 70_000; });
    const h = await historyOf(t, id);
    expect(h.status).toBe('removed');
    expect(await h.back(h.steps.at(-1)!.id)).toMatchObject({
      status: 'blocked', text: expect.stringContaining('Tháng 8: phở bò · 70.000đ'),
    });
    await t.minutes(2);
    expect(rows(t)).toHaveLength(2);
  });

  it('xoá tay rồi Ctrl+Z, bot chưa kịp nhận ra → không ghi thêm dòng thứ hai', async () => {
    const { t, id } = await edited((r, x) => { x.food_8!.splice(x.food_8!.indexOf(r), 1); });
    t.byHand((x) => { x.food_8!.push(['[hsbc] phở', day(10), 50_000]); });
    const h = await historyOf(t, id);
    expect(await h.back(h.steps.at(-1)!.id)).toMatchObject({ status: 'blocked' });
    await t.minutes(10);
    expect(rows(t)).toHaveLength(2);
    expect((await historyOf(t, id)).status).toBe('excel');
  });

  /** A 50k và B 70k cùng tên, cùng ngày. A đã bị sửa tay thành `to`, bot đã nhận ra. Trả về A. */
  async function pair(to: number, b = 70_000) {
    const t = await synced();
    await t.say(`/food phở hsbc ${b / 1000}k`);
    await t.say('/food phở hsbc 50k');
    await t.minutes(8);
    const mine = t.tables.food_8!.filter((r) => r[0] === '[hsbc] phở').at(-1)!;
    expect(mine[2]).toBe(50_000);
    t.byHand(() => { mine[2] = to; });
    await t.minutes(8);
    return { t, amounts: () => rows(t).filter((r: unknown[]) => r[0] === '[hsbc] phở').map((r: unknown[]) => r[2]).sort() };
  }

  it('sửa tay rồi trả lại như cũ, trùng khoản khác → Sửa tiền và /undo vẫn đúng khoản', async () => {
    const { t, amounts } = await pair(70_000);
    t.byHand((x) => { x.food_8!.filter((r) => r[2] === 70_000).at(-1)![2] = 50_000; });
    await t.press('Sửa tiền');
    await t.say('60k');
    expect(amounts()).toEqual([60_000, 70_000]);
    expect(t.expenses().map((r: any) => r[2]).sort()).toEqual(expect.arrayContaining([60_000, 70_000]));
    await t.say('/undo');
    expect(amounts()).toEqual([70_000]);
  });

  it('sửa tay lần nữa mà bot chưa nhận ra, còn khoản giống hệt bản cũ → không đụng khoản kia', async () => {
    const { t, amounts } = await pair(80_000, 40_000);
    t.byHand((x) => { x.food_8!.find((r) => r[2] === 40_000)![2] = 50_000; });
    await t.minutes(8);
    t.byHand((x) => { x.food_8!.find((r) => r[2] === 80_000)![2] = 90_000; });
    await t.press('Hoàn tác');
    expect(amounts()).toEqual([50_000, 90_000]);
    expect(t.sent.some((s) => s.includes('Không thấy dòng nào khớp'))).toBe(true);
    await t.say('/undo');
    expect(amounts()).toEqual([50_000, 90_000]);
  });

  it('dời tay sang tháng cũ, bot chưa đọc lại tháng đó → chưa cho lấy lại; đọc rồi thì báo nó đang ở đâu', async () => {
    const { t, id } = await edited(() => {});
    t.byHand((x) => {
      const at = x.food_8!.findIndex((r) => r[0] === '[hsbc] phở');
      (x.food_3 ??= []).push(x.food_8!.splice(at, 1)[0]!);
    });
    const seen = new Set<string>();
    for (let i = 0; i < 20; i++) {
      await t.minutes(1);
      const h = await historyOf(t, id);
      if (h.status !== 'removed') continue;
      const r = await h.back(h.steps.at(-1)!.id) as { status: string; text: string };
      expect(r.status).toBe('blocked');
      seen.add(r.text);
    }
    expect([...seen]).toEqual([expect.stringContaining('bấm lại sau khoảng 10 phút'), expect.stringContaining('Tháng 3')]);
  });

  it('ghi trùng rồi xoá tay một dòng → /undo và nút của khoản mới hơn vẫn dùng được', async () => {
    const t = await synced();
    await t.say('/food phở 50k');
    await t.say('/food phở 50k');
    await t.minutes(8);
    t.byHand((x) => { x.food_8!.splice(x.food_8!.findIndex((r) => r[0] === 'phở'), 1); });
    await t.minutes(8);
    await t.press('Sửa tiền');
    await t.say('60k');
    expect(rows(t)).toEqual([['cơm', day(9), 30_000], ['phở', day(10), 60_000]]);
    await t.say('/undo');
    expect(rows(t)).toEqual([['cơm', day(9), 30_000]]);
  });

  it('sửa một khoản không có trong bản chép → không lấy mất mã của khoản giống hệt', async () => {
    const t = await synced();
    await t.say('/food phở 50k');
    const first = t.idOf('phở');
    await t.say('/food phở 50k');
    t.sqlite.prepare("DELETE FROM expense WHERE description = 'phở' AND entry_id <> ?").run(first);
    await t.press('Sửa tiền');
    await t.say('60k');
    const amounts = t.sqlite.prepare("SELECT entry_id, amount FROM expense WHERE description = 'phở' ORDER BY amount").all() as any[];
    expect(amounts.map((r) => r.amount)).toEqual([50_000, 60_000]);
    expect(amounts[0].entry_id).toBe(first);
  });

  it('sửa hai ô rồi trả lại từng ô → các nút lại dùng được', async () => {
    const { t, id } = await edited((r) => { r[0] = 'phở bò'; r[2] = 70_000; });
    t.byHand((x) => { x.food_8!.find((r) => r[0] === 'phở bò')![0] = '[hsbc] phở'; });
    await t.minutes(8);
    t.byHand((x) => { x.food_8!.find((r) => r[0] === '[hsbc] phở')![2] = 50_000; });
    await t.minutes(8);
    await t.press('Sửa tiền');
    await t.say('60k');
    expect(rows(t)).toEqual([['cơm', day(9), 30_000], ['[hsbc] phở', day(10), 60_000]]);
    expect(t.idOf('[hsbc] phở')).toBe(id);
  });

  it('sửa hai khoản na ná nhau cùng một lúc → không lẫn khoản nọ sang khoản kia', async () => {
    const t = await synced();
    await t.say('/food phở 70k');
    await t.say('/food phở 50k');
    await t.minutes(8);
    t.byHand((x) => {
      x.food_8!.find((r) => r[2] === 50_000)![2] = 55_000;
      x.food_8!.find((r) => r[2] === 70_000)![2] = 75_000;
    });
    await t.minutes(8);
    await t.press('Hoàn tác');
    expect(rows(t).map((r: unknown[]) => r[2]).sort()).toEqual([30_000, 55_000, 75_000]);
  });

  it('có dòng gõ tay giống hệt, xoá một dòng → khoản bot ghi vẫn còn trong Excel', async () => {
    const { t, id } = await edited((r, x) => { x.food_8!.push([...r]); });
    t.byHand((x) => { x.food_8!.splice(x.food_8!.findIndex((r) => r[0] === '[hsbc] phở'), 1); });
    await t.minutes(8);
    expect((await historyOf(t, id)).status).toBe('excel');
  });
});
