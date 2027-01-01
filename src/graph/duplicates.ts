import { deaccent } from '../parse/date';
import { type SheetData, cellAt, colOffset, num, text } from './sheet';

/** Mọi khối bảng nhóm trên sheet tháng: hai khối chi A:C, E:G và khối thu/đầu tư/tiết kiệm I:K. */
const ALL_BLOCKS = [0, 4, 8] as const;

export interface MonthSheet { name: string; data: SheetData }

export interface DuplicateRow {
  sheet: string;
  /** Tên nhóm đúng như trên sheet */
  category: string;
  /** Số dòng Excel (1-based) tại lúc đọc */
  row: number;
}

/** Các dòng cùng ngày, cùng số tiền, cùng mô tả. */
export interface DuplicateGroup {
  key: string;
  description: string;
  serial: number;
  amount: number;
  rows: DuplicateRow[];
}

const SOURCE_PREFIX = /^\[\w+\]\s*/;

const startRow = (address: string): number =>
  Number(/!\$?[A-Z]+\$?(\d+)/.exec(address)?.[1] ?? 1);

export const normalize = (description: string): string =>
  deaccent(description.replace(SOURCE_PREFIX, '')).replace(/\s+/g, ' ').trim();

/**
 * Gom mọi khoản theo ngày + số tiền + mô tả (không phân biệt hoa thường, dấu, nguồn trả sau),
 * kể cả khi nằm ở hai nhóm hay hai sheet khác nhau. Dòng thiếu ngày, thiếu mô tả hoặc số tiền 0
 * bị bỏ qua. Dòng tổng và tiêu đề không có ngày nên tự rơi ra. Ngày mới nhất trước.
 */
export function groupRows(sheets: MonthSheet[]): DuplicateGroup[] {
  const groups = new Map<string, DuplicateGroup>();
  for (const { name, data } of sheets) {
    const off = colOffset(data.address);
    const first = startRow(data.address);
    for (const c of ALL_BLOCKS) {
      let lastText = '';
      let category = '';
      data.values.forEach((row, i) => {
        const raw = cellAt(row, c, off);
        // Mô tả toàn chữ số ("100") được Excel lưu thành số.
        const description = typeof raw === 'number' ? String(raw) : text(raw);
        const serial = num(cellAt(row, c + 1, off));
        const amount = num(cellAt(row, c + 2, off));
        if (amount === null) {
          // Tên nhóm là ô chữ ngay trên dòng tiêu đề cột ("Mô tả", "Ngày", "số tiền").
          if (text(cellAt(row, c + 1, off)) && text(cellAt(row, c + 2, off))) category = lastText;
          else if (description) lastText = description;
          return;
        }
        if (serial === null || amount === 0 || !description) return;
        const key = `${serial}|${amount}|${normalize(description)}`;
        const at = { sheet: name, category, row: first + i };
        const group = groups.get(key);
        if (group) group.rows.push(at);
        else groups.set(key, { key, description, serial, amount, rows: [at] });
      });
    }
  }
  return [...groups.values()].sort((a, b) => b.serial - a.serial);
}

/** Nghi trùng y hệt: nhóm có từ hai dòng. */
export const exactDuplicates = (groups: DuplicateGroup[]): DuplicateGroup[] =>
  groups.filter((g) => g.rows.length > 1);

/** Hai nhóm cùng ngày, cùng số tiền nhưng khác mô tả: có thể là một khoản ghi hai kiểu. */
export type Pair = [DuplicateGroup, DuplicateGroup];

/**
 * Mọi cặp cần hỏi AI. Cặp mà cả hai mô tả đều đã có trong `previous` (bản sao lưu trước) thì
 * đã được hỏi lần đó rồi, bỏ qua.
 */
export function pairsToCompare(groups: DuplicateGroup[], previous: DuplicateGroup[]): Pair[] {
  const before = new Set(previous.map((g) => g.key));
  const pairs: Pair[] = [];
  groups.forEach((a, i) => {
    for (const b of groups.slice(i + 1)) {
      if (a.serial !== b.serial || a.amount !== b.amount) continue;
      if (!(before.has(a.key) && before.has(b.key))) pairs.push([a, b]);
    }
  });
  return pairs;
}

/** Tách nhóm chưa từng báo khỏi nhóm đã có, với ít nhất ngần ấy dòng, trong bản sao lưu trước. */
export function splitReported(
  current: DuplicateGroup[], previous: DuplicateGroup[],
): { fresh: DuplicateGroup[]; reported: number } {
  const before = new Map(previous.map((g) => [g.key, g.rows.length]));
  const fresh = current.filter((g) => g.rows.length > (before.get(g.key) ?? 0));
  return { fresh, reported: current.length - fresh.length };
}
