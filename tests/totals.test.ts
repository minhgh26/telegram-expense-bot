import { describe, expect, it } from 'vitest';
import { computeTotals, sumDay } from '../src/graph/totals';

const T = 46242; // 08/08/2026
const e = '';

/** Dựng sheet giả theo đúng bố cục thật: A..O là 15 cột. */
const row = (cells: Record<number, unknown>): unknown[] =>
  Array.from({ length: 15 }, (_, i) => cells[i] ?? e);

const sheet = {
  address: 'Tháng 8!A1:O10',
  values: [
    /* r1  */ row({ 0: 'Ăn uống sinh hoạt', 12: 'Phân loại', 13: 'Số tiền' }),
    /* r2  */ row({ 0: 'Mô tả chi tiêu', 1: 'Ngày', 2: 'số tiền', 12: 'Ăn uống sinh hoạt', 13: 890_000 }),
    /* r3  */ row({ 4: 'bạc xỉu', 5: T, 6: 20_000, 12: 'Linh tinh', 13: 37_000 }),
    /* r4  */ row({ 0: 'cơm trưa', 1: T, 2: 40_000, 12: 'Chi tiêu bắt buộc', 13: 2_000_000 }),
    /* r5  */ row({ 0: 'cơm tối', 1: 46_241, 2: 35_000, 12: 'Chi tiêu khác', 13: 143_000 }),
    /* r6  */ row({ 4: 'xúc xích', 5: T, 6: 17_000, 12: 'Phương tiện di chuyển', 13: 0 }),
    /* r7  */ row({ 12: 'Ăn ngoài', 13: 170_000 }),
    /* r8  */ row({ 8: 'Mẹ trả nợ', 9: T, 10: 3_000_000, 12: 'Tổng chi', 13: 3_240_000 }),
    /* r9  */ row({ 0: '    Tổng cộng      ', 2: 890_000, 12: 'Thu nhập', 13: 3_000_000 }),
  ],
};

const SPEND_50K = { amount: 50_000, spend: true };
const INCOME_20TR = { amount: 20_000_000, spend: false };

describe('computeTotals — khoản chi vừa ghi được cộng vào cả ba tổng', () => {
  it('cộng khoản vừa ghi vào tổng nhóm trong M:O', () =>
    expect(computeTotals(sheet, 'Ăn uống sinh hoạt', T, SPEND_50K).categoryMonth)
      .toBe(940_000));

  it('cộng khoản vừa ghi vào Tổng chi trong M:O', () =>
    expect(computeTotals(sheet, 'Ăn uống sinh hoạt', T, SPEND_50K).monthSpend)
      .toBe(3_290_000));

  it('cộng khoản vừa ghi vào chi hôm nay từ khối A:C và E:G', () =>
    // 40.000 (A:C r4) + 20.000 (E:G r3) + 17.000 (E:G r6) + 50.000 vừa ghi = 127.000
    expect(computeTotals(sheet, 'Ăn uống sinh hoạt', T, SPEND_50K).today).toBe(127_000));

  it('KHÔNG tính khối I:K vào chi hôm nay', () =>
    // "Mẹ trả nợ" 3.000.000 ở I:K cùng ngày nhưng là thu nhập.
    expect(computeTotals(sheet, 'Ăn uống sinh hoạt', T, SPEND_50K).today).toBeLessThan(3_000_000));

  it('ngày khác cho tổng khác — dùng cho ghi lùi ngày', () =>
    expect(computeTotals(sheet, 'Ăn uống sinh hoạt', 46_241, SPEND_50K).today).toBe(85_000));

  it('nhóm không có trong bảng M:O → tổng nhóm bằng đúng khoản vừa ghi', () =>
    expect(computeTotals(sheet, 'Không tồn tại', T, SPEND_50K).categoryMonth).toBe(50_000));

  it('sheet rỗng → tổng bằng đúng khoản vừa ghi', () =>
    expect(computeTotals({ address: 'Tháng 9!A1:A1', values: [] }, 'Ăn uống sinh hoạt', T, SPEND_50K))
      .toEqual({ categoryMonth: 50_000, today: 50_000, monthSpend: 50_000 }));
});

it('computeTotals: nhãn Ăn ngoài trên sheet viết khác → dòng 1 vẫn cộng vào tổng sẵn có', () => {
  const values = sheet.values.map((r) => r.map((v) => (v === 'Ăn ngoài' ? 'Ăn hàng' : v)));
  expect(computeTotals({ ...sheet, values }, 'Ăn ngoài', T, SPEND_50K).categoryMonth).toBe(220_000);
});

describe('computeTotals — khoản không phải chi (thu nhập, đầu tư, tiết kiệm)', () => {
  it('dòng 1 cộng khoản vừa ghi; Tổng chi và chi hôm nay giữ nguyên', () =>
    expect(computeTotals(sheet, 'Thu nhập', T, INCOME_20TR)).toEqual({
      categoryMonth: 23_000_000, today: 77_000, monthSpend: 3_240_000,
    }));

  it('nhóm không có trong M:O: dòng 1 bằng đúng khoản vừa ghi', () =>
    expect(computeTotals(sheet, 'Đầu tư', T, { amount: 1_000_000, spend: false }).categoryMonth)
      .toBe(1_000_000));

  it('sheet rỗng: dòng 1 bằng khoản vừa ghi, Tổng chi và chi hôm nay vẫn 0', () =>
    expect(computeTotals({ address: 'Tháng 9!A1:A1', values: [] }, 'Ăn uống sinh hoạt', T, INCOME_20TR))
      .toEqual({ categoryMonth: 20_000_000, today: 0, monthSpend: 0 }));

  it('vùng bắt đầu từ cột M vẫn đọc đúng bảng tổng hợp', () => {
    // Cắt 12 cột đầu và khai báo địa chỉ bắt đầu từ M — mô phỏng cách usedRange
    // hành xử khi sheet trống các cột bên trái. Khối chi tiêu A:C và E:G nằm
    // ngoài vùng này nên `today` phải bằng 0, KHÔNG được đọc nhầm sang cột khác.
    const onlySummary = {
      address: 'Tháng 8!M1:O10',
      values: sheet.values.map((r) => r.slice(12)),
    };
    const t = computeTotals(onlySummary, 'Ăn uống sinh hoạt', T, INCOME_20TR);
    expect(t.categoryMonth).toBe(20_890_000);
    expect(t.monthSpend).toBe(3_240_000);
    expect(t.today).toBe(0);
  });
});

describe('sumDay', () => {
  it('cộng đúng các khoản chi của một ngày', () =>
    expect(sumDay(sheet, T)).toBe(77_000));

  it('ngày không có khoản nào → 0', () =>
    expect(sumDay(sheet, 46_000)).toBe(0));
});
