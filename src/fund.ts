import type { DeferredSource } from './config';
import type { Balances } from './parse/fund';

/** Tiền vào và ra khỏi ba tài khoản theo sổ, không gồm lúc trả thẻ và ví trả sau. */
export interface Flow { income: number; spend: number; saved: number }

/** Một lần kiểm quỹ. Mỗi ngày giữ một lần: nhập lại trong ngày là sửa. */
export interface FundCheck {
  /** Serial ngày Excel */
  day: number;
  balances: Balances;
  /** Mốc đã trả của từng nguồn trả sau lúc kiểm */
  paid: Partial<Record<DeferredSource, number>>;
  /** Các khoản mang ngày `day` đã có trong sổ lúc kiểm; khoản ghi thêm sau đó thuộc kỳ kế tiếp */
  dayFlow: Flow;
}

/** Cùng câu lệnh với migrations/0014_fund.sql. */
const TABLES = [
  `CREATE TABLE IF NOT EXISTS fund_check (
     day INTEGER PRIMARY KEY, balances TEXT NOT NULL, paid TEXT NOT NULL, day_flow TEXT NOT NULL,
     created_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS fund_reminder (
     id INTEGER PRIMARY KEY CHECK (id = 1), chat_id INTEGER NOT NULL, reminded_for INTEGER)`,
];
const ready = new WeakSet<D1Database>();

/** Tự tạo bảng thay vì chờ chạy migration: deploy từ cloud không có quyền D1. */
async function ensureTables(db: D1Database): Promise<void> {
  if (ready.has(db)) return;
  await db.batch(TABLES.map((sql) => db.prepare(sql)));
  ready.add(db);
}

/** Lần kiểm gần nhất trước ngày `before`. */
export async function lastFundCheck(db: D1Database, before: number): Promise<FundCheck | null> {
  await ensureTables(db);
  const r = await db.prepare(
    'SELECT day, balances, paid, day_flow FROM fund_check WHERE day < ? ORDER BY day DESC LIMIT 1',
  ).bind(before).first<{ day: number; balances: string; paid: string; day_flow: string }>();
  return r && {
    day: r.day, balances: JSON.parse(r.balances), paid: JSON.parse(r.paid), dayFlow: JSON.parse(r.day_flow),
  };
}

export async function saveFundCheck(db: D1Database, c: FundCheck): Promise<void> {
  await ensureTables(db);
  await db.prepare(
    'INSERT OR REPLACE INTO fund_check (day, balances, paid, day_flow, created_at) VALUES (?, ?, ?, ?, ?)',
  ).bind(c.day, JSON.stringify(c.balances), JSON.stringify(c.paid), JSON.stringify(c.dayFlow), Date.now()).run();
}

/** Bật tin nhắc hằng tuần, gửi về chat này. */
export async function startFundReminder(db: D1Database, chatId: number): Promise<void> {
  await ensureTables(db);
  await db.prepare(
    `INSERT INTO fund_reminder (id, chat_id) VALUES (1, ?)
     ON CONFLICT(id) DO UPDATE SET chat_id = excluded.chat_id`,
  ).bind(chatId).run();
}

export async function stopFundReminder(db: D1Database): Promise<void> {
  await ensureTables(db);
  await db.prepare('DELETE FROM fund_reminder').run();
}

/** Giành quyền nhắc ngày `day`; trả về chat cần gửi, `null` = đang tắt hoặc hôm đó đã nhắc. */
export async function claimFundReminder(db: D1Database, day: number): Promise<number | null> {
  await ensureTables(db);
  const r = await db.prepare(
    'UPDATE fund_reminder SET reminded_for = ? WHERE reminded_for IS NOT ? RETURNING chat_id',
  ).bind(day, day).first<{ chat_id: number }>();
  return r?.chat_id ?? null;
}

/** Gửi hỏng: bỏ dấu để lượt cron sau nhắc lại. */
export async function releaseFundReminder(db: D1Database): Promise<void> {
  await db.prepare('UPDATE fund_reminder SET reminded_for = NULL').run();
}
