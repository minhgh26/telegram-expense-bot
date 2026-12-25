import { describe, expect, it } from 'vitest';
import {
  type MonthSheet, exactDuplicates, groupRows, pairsToCompare, splitReported,
} from '../src/graph/duplicates';

const findDuplicates = (sheets: MonthSheet[]) => exactDuplicates(groupRows(sheets));

const T = 46_381; // 25/12/2026
const row = (cells: Record<number, unknown>): unknown[] =>
  Array.from({ length: 15 }, (_, i) => cells[i] ?? '');
const sheet = (name: string, values: unknown[][], from = 'A1') =>
  ({ name, data: { address: `${name}!${from}:O99`, values } });

const HEAD = [
  row({ 0: 'Ăn uống sinh hoạt', 4: 'Linh tinh', 8: 'Thu nhập' }),
  row({ 0: 'Mô tả', 1: 'Ngày', 2: 'số tiền', 4: 'Mô tả', 5: 'Ngày', 6: 'số tiền', 8: 'Mô tả', 9: 'Ngày', 10: 'số tiền' }),
];
const dup = (...rows: unknown[][]) => findDuplicates([sheet('Tháng 12', [...HEAD, ...rows])]);

describe('nghi trùng y hệt', () => {
  it('cùng ngày, số tiền, mô tả → một nhóm, kèm tên nhóm và số dòng Excel', () =>
    expect(dup(row({ 0: 'gửi xe', 1: T, 2: 5000 }), row({ 0: 'gửi xe', 1: T, 2: 5000 }))).toMatchObject([{
      description: 'gửi xe', serial: T, amount: 5000,
      rows: [
        { sheet: 'Tháng 12', category: 'Ăn uống sinh hoạt', row: 3 },
        { sheet: 'Tháng 12', category: 'Ăn uống sinh hoạt', row: 4 },
      ],
    }]));

  it('khác hoa thường, dấu, khoảng trắng, nguồn, nhóm → vẫn nghi trùng', () => {
    const [g] = dup(row({ 0: '[hsbc] Cà  phê', 1: T, 2: 35_000, 4: 'ca phe ', 5: T, 6: 35_000 }));
    expect(g!.rows.map((r) => r.category)).toEqual(['Ăn uống sinh hoạt', 'Linh tinh']);
  });

  it('khác ngày, số tiền hoặc mô tả → không trùng', () =>
    expect(dup(
      row({ 0: 'a', 1: T, 2: 5000 }), row({ 0: 'a', 1: T + 1, 2: 5000 }),
      row({ 0: 'a', 1: T, 2: 6000 }), row({ 0: 'b', 1: T, 2: 5000 }),
    )).toEqual([]));

  it('dòng trống, dòng tổng, dòng thiếu ngày → bỏ qua', () => {
    const total = row({ 0: 'Tổng cộng', 2: 9000 });
    const undated = row({ 0: 'x', 2: 9000 });
    expect(dup(row({}), row({}), total, total, undated, undated)).toEqual([]);
  });

  it('khối thu nhập và mô tả toàn chữ số cũng được đối chiếu', () =>
    expect(dup(row({ 8: 100, 9: T, 10: 1 }), row({ 8: '100', 9: T, 10: 1 }))).toHaveLength(1));

  it('hai sheet khác nhau, vùng đọc không bắt đầu ở A1 → vẫn đúng số dòng', () => {
    const one = row({ 0: 'a', 1: T, 2: 5000 });
    const [g] = findDuplicates([sheet('Tháng 11', [one], 'A5'), sheet('Tháng 12', [one])]);
    expect(g!.rows.map((r) => [r.sheet, r.row])).toEqual([['Tháng 11', 5], ['Tháng 12', 1]]);
  });
});

it('splitReported: nhóm đã báo thì bỏ, thêm dòng thứ ba thì báo lại', () => {
  const r = row({ 0: 'a', 1: T, 2: 5000 });
  expect(splitReported(dup(r, r), dup(r, r))).toEqual({ fresh: [], reported: 1 });
  expect(splitReported(dup(r, r, r), dup(r, r)).fresh).toHaveLength(1);
  expect(splitReported(dup(r, r), []).fresh).toHaveLength(1);
});

describe('pairsToCompare', () => {
  const groups = (...rows: unknown[][]) => groupRows([sheet('Tháng 12', [...HEAD, ...rows])]);
  const a = row({ 0: 'cà phê', 1: T, 2: 35_000 });
  const b = row({ 4: 'cafe sữa', 5: T, 6: 35_000 });

  it('cùng ngày, cùng số tiền, khác mô tả → một cặp', () =>
    expect(pairsToCompare(groups(a, b), []).map((p) => p.map((g) => g.description)))
      .toEqual([['cà phê', 'cafe sữa']]));

  it('khác số tiền hoặc khác ngày → không hỏi', () =>
    expect(pairsToCompare(groups(
      a, row({ 0: 'x', 1: T, 2: 1 }), row({ 0: 'y', 1: T + 1, 2: 35_000 }),
    ), [])).toEqual([]));

  it('cả hai đã có trong bản sao lưu trước → không hỏi lại; chỉ một thì vẫn hỏi', () => {
    expect(pairsToCompare(groups(a, b), groups(a, b))).toEqual([]);
    expect(pairsToCompare(groups(a, b), groups(a))).toHaveLength(1);
  });
});
