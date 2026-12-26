// @ts-expect-error: dự án không cài @types/node.
import { readFileSync, readdirSync } from 'node:fs';
// @ts-expect-error: như trên. SQLite có sẵn trong Node.
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { d1Of } from './d1';
import type { Env } from '../src/env';
import worker from '../src/index';
import { toExcelSerial } from '../src/parse/date';

/** Tin Telegram đi vào → file nào nhận dòng, bot trả lời gì. Graph và D1 đều giả. */
interface GraphCall { method: string; url: string; body: string }

function setup(withFile2027 = true, lastWrite: object | null = null) {
  const graph: GraphCall[] = [];
  const sent: string[] = [];
  const sqlite = new DatabaseSync(':memory:');
  for (const f of readdirSync('migrations').sort()) sqlite.exec(readFileSync(`migrations/${f}`, 'utf8'));
  sqlite.prepare('INSERT INTO ms_token VALUES (1, ?, ?, ?)').run('R', 'A', Date.now() + 3_600_000);
  if (lastWrite) {
    const w = lastWrite as Record<string, any>;
    sqlite.prepare('INSERT INTO last_write VALUES (1, ?, ?, ?, ?, ?)')
      .run(w.sheet, w.table_name, w.row_index, w.values_json, w.created_at ?? 1);
  }
  const env = {
    DB: d1Of(sqlite),
    MS_CLIENT_ID: 'C', TELEGRAM_BOT_TOKEN: 'B', TELEGRAM_SECRET: 'S', ALLOWED_CHAT_ID: '1',
    DRIVE_ITEM_ID: 'FILE26',
    ...(withFile2027 ? { DRIVE_ITEM_ID_2027: 'FILE27' } : {}),
  } as Env;

  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    if (url.includes('api.telegram.org')) {
      sent.push(JSON.parse(init.body as string).text);
      return Response.json({});
    }
    graph.push({ method: init.method ?? 'GET', url, body: String(init.body ?? '') });
    if (init.method === 'DELETE') return new Response(null, { status: 204 });
    if (url.includes('rows/add')) return Response.json({ index: 0 });
    if (url.includes('dataBodyRange')) {
      return Response.json({ values: [['cơm', toExcelSerial({ y: 2026, m: 12, d: 31 }), 40000]] });
    }
    return Response.json({ address: 'S!A1:N1', values: [] });
  }));

  const send = (text: string) => worker.fetch(new Request('https://w.example/', {
    method: 'POST',
    headers: { 'x-telegram-bot-api-secret-token': 'S' },
    body: JSON.stringify({ message: { chat: { id: 1 }, from: { id: 1 }, text, date: 0 } }),
  }), env);
  return { graph, sent, send };
}

/** File và bảng nhận khoản. */
const added = (graph: GraphCall[]) => graph
  .filter((c) => c.url.includes('rows/add'))
  .map((c) => /items\/(\w+)\/workbook\/tables\/(\w+)/.exec(c.url)?.slice(1).join(' '));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.UTC(2026, 11, 31, 17, 5)); // 00:05 ngày 01/01/2027 giờ VN
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('00:05 ngày 1/1/2027', () => {
  it('khoản hôm nay → file 2027, mọi lệnh Graph của khoản đều vào file 2027', async () => {
    const { graph, sent, send } = setup();
    await send('/food ăn sáng 40k');
    expect(new Set(added(graph))).toEqual(new Set(['FILE27 food_1']));
    expect(graph.every((c) => c.url.includes('FILE27'))).toBe(true);
    expect(sent[0]).toContain('· 01/01 →');
  });

  it.each(['hqua', '31/12', '31/12/2026'])('%s → file 2026, tin ✅ hiện rõ năm', async (day) => {
    const { graph, sent, send } = setup();
    await send(`/food ${day} ăn tối 40k`);
    expect(new Set(added(graph))).toEqual(new Set(['FILE26 food_12']));
    expect(sent[0]).toContain('· 31/12/2026 →');
    expect(sent.join('\n')).toContain('Tổng chi T12/2026');
  });

  it('/undo khoản của 31/12 → xoá trong file 2026', async () => {
    const { graph, sent, send } = setup(true, {
      sheet: 'Tháng 12', table_name: 'food_12', row_index: 0,
      values_json: JSON.stringify(['cơm', toExcelSerial({ y: 2026, m: 12, d: 31 }), 40000]),
    });
    await send('/undo');
    expect(graph.filter((c) => c.method === 'DELETE').map((c) => c.url))
      .toEqual([expect.stringContaining('/items/FILE26/workbook/tables/food_12/')]);
    expect(sent[0]).toContain('Đã hoàn tác');
  });

  // /thang còn đọc tháng 12 ở file 2026 để so sánh — xem tests/month.test.ts.
  it('/today đọc file 2027', async () => {
    const { graph, send } = setup();
    await send('/today');
    expect(graph).toHaveLength(1);
    expect(graph[0]!.url).toContain('/items/FILE27/');
  });

  it.each(['/food ăn sáng 40k', '/today', '/thang'])(
    'chưa có file 2027: %s → báo thiếu file, không ghi gì', async (text) => {
      const { graph, sent, send } = setup(false);
      await send(text);
      expect(added(graph)).toEqual([]);
      expect(sent).toHaveLength(1);
      expect(sent[0]).toContain('Bot chưa có file Excel cho năm 2027.');
    },
  );
});
