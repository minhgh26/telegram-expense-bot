import { isCategory } from '../config';
import type { BookRow } from './month';

/** Một dòng Excel mà D1 đang nhớ, kèm mã của nó. */
export type StoredRow = BookRow & { entryId: string };

export interface RowDiff {
  /** `quiet`: Excel tự đổi kiểu ô, không phải người dùng sửa. */
  edited: { entryId: string; from: BookRow; to: BookRow; quiet: boolean }[];
  added: BookRow[];
  removed: StoredRow[];
}

const sameText = (a: BookRow, b: BookRow) => a.description === b.description;
/** Tên bảng lạ thì không biết là nhóm nào, nên không coi là khác nhóm. */
const sameCategory = (a: BookRow, b: BookRow) =>
  a.category === b.category || !isCategory(a.category) || !isCategory(b.category);
const sameCells = (a: BookRow, b: BookRow) => sameText(a, b) && a.serial === b.serial && a.amount === b.amount;
const mostlySame = (a: BookRow, b: BookRow) =>
  Number(sameText(a, b)) + Number(a.serial === b.serial) + Number(a.amount === b.amount) >= 2;

/** Mô tả "1/2" ghi vào Excel thành số ngày, đọc về là "46054". */
const turnedIntoNumber = (from: BookRow, to: BookRow) =>
  !sameText(from, to) && /^-?\d+(\.\d+)?$/.test(to.description)
  && from.serial === to.serial && from.amount === to.amount;

/**
 * So các dòng D1 nhớ với các dòng vừa đọc của cùng một sheet. Thứ tự dòng không quan trọng. Dòng
 * không khớp hẳn thì ghép với dòng cùng ba ô ở nhóm khác (đổi nhóm), rồi dòng cùng nhóm có hai trên
 * ba ô giống nhau (sửa một ô). Còn lại là thêm và mất. Có hơn một cách ghép thì không đoán: ghép nhầm là các nút
 * sửa nhầm khoản. Khoản giống hệt nhau thì khoản đứng trước trong `old` được giữ.
 */
export function diffRows(old: StoredRow[], fresh: BookRow[]): RowDiff {
  let left = old;
  let right = fresh;
  const edited: RowDiff['edited'] = [];
  const pairUp = (same: (a: BookRow, b: BookRow) => boolean, onPair?: (a: StoredRow, b: BookRow) => void) => {
    const rest = [...right];
    left = left.filter((a) => {
      const at = rest.findIndex((b) => same(a, b));
      if (at === -1) return true;
      onPair?.(a, rest.splice(at, 1)[0]!);
      if (!onPair) rest.splice(at, 1);
      return false;
    });
    right = rest;
  };
  const edit = ({ entryId, ...from }: StoredRow, to: BookRow) =>
    edited.push({ entryId, from, to, quiet: turnedIntoNumber(from, to) });
  pairUp((a, b) => a.category === b.category && sameCells(a, b));
  pairUp((a, b) => sameCategory(a, b) && sameCells(a, b));
  pairUp(sameCells, edit);
  const similar = (a: BookRow, b: BookRow) => sameCategory(a, b) && mostlySame(a, b);
  const [mine, theirs] = [left, right];
  pairUp((a, b) => similar(a, b)
    && mine.filter((x) => similar(x, b)).length === 1 && theirs.filter((x) => similar(a, x)).length === 1, edit);
  return { edited, added: right, removed: left };
}
