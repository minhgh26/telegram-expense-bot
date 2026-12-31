import type { ExactEntry } from '../handlers/write';
import { ensureLedger } from '../ledger';
import { fromExcelSerial, toExcelSerial } from '../parse/date';
import { ensureQueueTables, listQueued } from '../queue';
import { parseIsoDate, plainText, withoutSource } from './entry';

/** Khoản đã ghi, hoặc tờ khác đang chờ, trông giống tờ biên lai đang xem. */
export interface Twin {
  /** Mã của khoản hoặc của tờ kia: người dùng đã được nhắc về nó thì lúc xác nhận không nhắc lại nữa. */
  id: string;
  /** Có khi trang Tháng này đang mở khoá: đây là nội dung sổ, không phải nội dung của tờ. */
  description?: string;
  /** YYYY-MM-DD */
  date?: string;
  /** Giống một tờ gửi trước cũng đang chờ, chưa phải khoản đã ghi. */
  waiting?: true;
}

export interface SlipLike {
  id: string;
  entry: { amount: number | null; description: string | null; date: string; unsure: 'date'[] } | null;
}

interface Known { id: string; description: string; serial: number; amount: number }

const isoOf = (serial: number): string => {
  const { y, m, d } = fromExcelSerial(serial);
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
};
const serialOf = (iso: string): number => toExcelSerial(parseIsoDate(iso)!);

/** Khoản trong bản chép Excel và khoản còn chờ vào Excel, từ ngày `from` tới ngày `to`, có một trong các số tiền này. */
async function knownEntries(db: D1Database, from: number, to: number, amounts: number[]): Promise<Known[]> {
  await ensureLedger(db);
  await ensureQueueTables(db);
  // Đọc hàng chờ TRƯỚC: khoản vừa chuyển sang Excel giữa hai lần đọc thì có ở cả hai, không lọt mất.
  const queued = (await listQueued(db)).map(({ id, entry }: { id: number; entry: ExactEntry & { entryId?: string } }) => ({
    id: entry.entryId ?? `q-${id}`, description: entry.description, serial: toExcelSerial(entry.date), amount: entry.amount,
  })).filter((q) => q.serial >= from && q.serial <= to && amounts.includes(q.amount));
  const { results } = await db.prepare(
    `SELECT entry_id AS id, description, serial, amount FROM expense
      WHERE serial >= ? AND serial < ? AND amount IN (SELECT value FROM json_each(?)) ORDER BY entry_id`,
  ).bind(from, to + 1, JSON.stringify(amounts)).all<Known>();
  const seen = new Set(results.map((r) => r.id));
  return [
    ...results.map((r) => ({ ...r, description: withoutSource(r.description), serial: Math.floor(r.serial) })),
    ...queued.filter((q) => !seen.has(q.id)),
  ];
}

/**
 * Tờ nào nghi trùng thì có trong kết quả. Nghi trùng = cùng số tiền và cùng ngày: khoản gõ tay thường có mô tả khác hẳn
 * nội dung chuyển khoản, nên không đòi giống mô tả. Lệch một ngày chỉ tính khi giống mô tả, hoặc khi ngày của tờ là
 * ngày đoán. Hai tờ đang chờ thì phải giống cả ba, và chỉ báo ở tờ gửi sau.
 *
 * `slips`: mọi tờ đang chờ của tài khoản, mới nhất trước. `details`: được xem nội dung sổ hay không.
 */
export async function findTwins(db: D1Database, slips: SlipLike[], details: boolean): Promise<Map<string, Twin>> {
  const ready = slips.flatMap(({ id, entry }) => (entry?.amount
    ? [{ id, amount: entry.amount, serial: serialOf(entry.date), text: plainText(entry.description ?? ''), guess: entry.unsure.includes('date') }] : []));
  const twins = new Map<string, Twin>();
  if (!ready.length) return twins;
  const days = ready.map((s) => s.serial);
  const known = await knownEntries(db, Math.min(...days) - 1, Math.max(...days) + 1, [...new Set(ready.map((s) => s.amount))]);

  ready.forEach((s, i) => {
    const score = (k: Known): number => {
      const gap = Math.abs(k.serial - s.serial);
      // Không được xem sổ thì cũng không được dò mô tả bằng cách đổi ngày rồi xem có lời nhắc hay không.
      const same = details && s.text !== '' && plainText(k.description) === s.text;
      if (k.amount !== s.amount || gap > 1 || (gap === 1 && !same && !s.guess)) return 0;
      return 1 + Number(same) * 2 + Number(gap === 0);
    };
    let best: Known | undefined;
    for (const k of known) if (score(k) > (best ? score(best) : 0)) best = k;
    if (best) {
      twins.set(s.id, { id: best.id, ...(details ? { description: best.description, date: isoOf(best.serial) } : {}) });
      return;
    }
    const other = ready.slice(i + 1).find((o) => o.amount === s.amount && o.serial === s.serial && o.text === s.text);
    if (other) twins.set(s.id, { id: other.id, waiting: true });
  });
  return twins;
}
