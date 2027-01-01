import { CATEGORIES, DEFERRED_SOURCES, type DeferredSource } from '../config';
import type { Flow, FundCheck } from '../fund';
import { ACCOUNT_KEYS, type Balances } from '../parse/fund';
import { deaccent } from '../parse/date';
import { normalize } from './duplicates';
import { type SpendRow, otherRows, sourceOf, spendRows } from './month';
import type { SheetData } from './sheet';
import { readSummary } from './summary';

/**
 * Một khoản trong sổ. `spend` = chi trả ngay, `card` = chi bằng nguồn trả sau (tiền chưa rời tài khoản),
 * `saved` = đầu tư và tiết kiệm.
 */
export interface LedgerRow {
  kind: 'income' | 'spend' | 'card' | 'saved';
  source: DeferredSource | null;
  description: string; date: number | null; amount: number;
}

const INCOME = deaccent(CATEGORIES.income.label);

export function ledgerRows(sheet: SheetData): LedgerRow[] {
  const row = (r: SpendRow, kind: LedgerRow['kind'], source: DeferredSource | null): LedgerRow =>
    ({ kind, source, description: r.description, date: r.date, amount: r.amount });
  return [
    ...spendRows(sheet).map((r) => {
      const source = sourceOf(r);
      return row(r, source ? 'card' : 'spend', source);
    }),
    ...otherRows(sheet).map((r) =>
      row(r, deaccent(r.category ?? '') === INCOME ? 'income' : 'saved', null)),
  ];
}

/** Cộng từng khoản có ra đúng bảng tổng hợp của sheet không. Không khớp thì có dòng bot đọc sai. */
export function matchesSummary(sheet: SheetData): boolean {
  const { total, others } = readSummary(sheet);
  const rows = ledgerRows(sheet);
  const sum = (kinds: LedgerRow['kind'][]) =>
    rows.reduce((n, r) => n + (kinds.includes(r.kind) ? r.amount : 0), 0);
  const income = others.find(([l]) => l === CATEGORIES.income.label)?.[1] ?? 0;
  const saved = others.reduce((n, [, v]) => n + v, 0) - income;
  return ([[sum(['spend', 'card']), total], [sum(['income']), income], [sum(['saved']), saved]] as const)
    .every(([a, b]) => Math.abs(a - b) < 1);
}

/** Tiền vào ra của các khoản có ngày trong [first, last]. */
export function flowOf(rows: LedgerRow[], first: number, last: number): Flow {
  const flow: Flow = { income: 0, spend: 0, saved: 0 };
  for (const { kind, date, amount } of rows) {
    if (kind !== 'card' && date !== null && date >= first && date <= last) flow[kind] += amount;
  }
  return flow;
}

export const totalOf = (b: Balances): number => ACCOUNT_KEYS.reduce((n, k) => n + b[k], 0);

export interface FundResult {
  previous: number;
  flow: Flow;
  /** Tiền trả thẻ và ví trong kỳ, suy ra từ mốc đã trả đổi giữa hai lần kiểm */
  cardPaid: number;
  expected: number;
  /** Số dư thật trừ số theo sổ: âm = thiếu tiền, dương = thừa tiền */
  gap: number;
}

/** So số dư thật với số theo sổ. `rows` phải gồm mọi khoản từ mốc đã trả cũ nhất của `before`. */
export function compareFund(rows: LedgerRow[], before: FundCheck, now: FundCheck): FundResult {
  const between = flowOf(rows, before.day + 1, now.day - 1);
  // Khoản mang ngày của lần kiểm trước mà lúc đó chưa có trong sổ là khoản tiêu sau khi kiểm.
  const late = flowOf(rows, before.day, before.day);
  const flow = { income: 0, spend: 0, saved: 0 };
  for (const k of ['income', 'spend', 'saved'] as const) {
    flow[k] = between[k] + late[k] - before.dayFlow[k] + now.dayFlow[k];
  }
  let cardPaid = 0;
  for (const r of rows) {
    if (!r.source || r.date === null) continue;
    const from = before.paid[r.source];
    const to = now.paid[r.source];
    if (from !== undefined && to !== undefined && r.date > from && r.date <= to) cardPaid += r.amount;
  }
  const previous = totalOf(before.balances);
  const expected = previous + flow.income - flow.spend - flow.saved - cardPaid;
  return { previous, flow, cardPaid, expected, gap: totalOf(now.balances) - expected };
}

export interface Habit { description: string; amount: number }
export type Clue =
  /** Khoản có số tiền đúng bằng số lệch. `times` > 1 = nhiều dòng y hệt trong cùng ngày */
  | { kind: 'same-amount'; row: LedgerRow; times: number }
  /** Ngày có thể sót khoản: chưa ghi gì, hoặc thiếu khoản tuần nào cũng có */
  | { kind: 'day'; day: number; empty: boolean; habits: Habit[] };

const MAX_CLUES = 3;
/** Khoản có vào cùng thứ ở ít nhất 3 trong 4 tuần liền trước thì coi là thói quen. */
const HABIT_WEEKS = 4;
const HABIT_MIN = 3;
export const HABIT_DAYS = HABIT_WEEKS * 7;

const median = (ns: number[]) => [...ns].sort((a, b) => a - b)[Math.floor(ns.length / 2)]!;

function sameAmount(rows: LedgerRow[], first: number, last: number, gap: number): Clue[] {
  // Thiếu tiền: khoản gắn nhãn thẻ có thể thật ra đã trả ngay. Thừa tiền: khoản đã trừ có thể chưa rời tài khoản.
  const kinds: LedgerRow['kind'][] = gap < 0 ? ['card'] : ['spend', 'saved'];
  const found = new Map<string, { row: LedgerRow; times: number }>();
  for (const row of rows) {
    if (row.date === null || row.date < first || row.date > last) continue;
    if (!kinds.includes(row.kind) || Math.abs(row.amount - Math.abs(gap)) >= 1) continue;
    const key = `${row.date}|${row.kind}|${normalize(row.description)}`;
    const seen = found.get(key);
    if (seen) seen.times += 1; else found.set(key, { row, times: 1 });
  }
  return [...found.values()].map((f) => ({ kind: 'same-amount', ...f }));
}

function suspiciousDays(rows: LedgerRow[], first: number, last: number, short: number): Clue[] {
  const byDay = new Map<number, Map<string, LedgerRow>>();
  for (const r of rows) {
    if (r.date === null || (r.kind !== 'spend' && r.kind !== 'card')) continue;
    const day = byDay.get(r.date) ?? new Map<string, LedgerRow>();
    day.set(normalize(r.description), r);
    byDay.set(r.date, day);
  }
  const clues: Extract<Clue, { kind: 'day' }>[] = [];
  for (let day = first; day <= last; day++) {
    const today = byDay.get(day);
    const usual = new Map<string, LedgerRow[]>();
    for (let w = 1; w <= HABIT_WEEKS; w++) {
      for (const [key, r] of byDay.get(day - 7 * w) ?? []) usual.set(key, [...(usual.get(key) ?? []), r]);
    }
    const habits = [...usual].filter(([key, seen]) => seen.length >= HABIT_MIN && !today?.has(key))
      .map(([, seen]): Habit => ({
        description: seen[0]!.description.replace(/^\[\w+\]\s*/, ''), amount: median(seen.map((r) => r.amount)),
      }))
      // Khoản quên ghi không thể lớn hơn nhiều so với số tiền thiếu.
      .filter((h) => h.amount <= short * 1.1)
      .sort((a, b) => b.amount - a.amount);
    if (!today || habits.length) clues.push({ kind: 'day', day, empty: !today, habits });
  }
  const weight = (c: typeof clues[number]) => c.habits.reduce((n, h) => n + h.amount, 0);
  return clues.sort((a, b) => Number(b.empty) - Number(a.empty) || weight(b) - weight(a) || b.day - a.day);
}

/** Chỗ nên xem lại, đáng ngờ nhất trước. Chỉ là gợi ý: số lệch có thể gộp từ nhiều khoản. */
export function cluesFor(rows: LedgerRow[], before: FundCheck, now: FundCheck, gap: number): Clue[] {
  const same = sameAmount(rows, before.day, now.day, gap);
  // Ngày kiểm trước và ngày kiểm này chỉ có một phần ngày nên không xét.
  const days = gap < 0 ? suspiciousDays(rows, before.day + 1, now.day - 1, -gap) : [];
  return [...same, ...days].slice(0, MAX_CLUES);
}

/** Số chưa trả theo sổ của từng nguồn đã đặt lịch, tính đến lần kiểm này. */
export function unpaidOf(rows: LedgerRow[], now: FundCheck): [DeferredSource, number][] {
  return (Object.keys(DEFERRED_SOURCES) as DeferredSource[]).flatMap((source) => {
    const from = now.paid[source];
    if (from === undefined) return [];
    const sum = rows.reduce((n, r) =>
      n + (r.source === source && r.date !== null && r.date > from && r.date <= now.day ? r.amount : 0), 0);
    return sum > 0 ? [[source, sum] as [DeferredSource, number]] : [];
  });
}
