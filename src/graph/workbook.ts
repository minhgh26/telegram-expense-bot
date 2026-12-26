import type { Env } from '../env';
import { graphFetch } from './client';
import { DATE_COL, ROW_WIDTH, type RowValues, type SheetData } from './sheet';
import { missingWorkbookText, workbookIdOf } from './workbook-year';

/** Mọi hàm dưới đây nhận `year`: tên bảng và sheet trùng nhau giữa các file năm. */
const itemId = (env: Env, year: number): string => {
  const id = workbookIdOf(env, year);
  if (!id) throw new Error(missingWorkbookText(year));
  return id;
};
const workbook = (id: string) => `/me/drive/items/${id}/workbook`;
const item = (env: Env, year: number) => workbook(itemId(env, year));
const tbl = (env: Env, year: number, table: string) =>
  `${item(env, year)}/tables/${encodeURIComponent(table)}`;

/**
 * Định dạng ngày của các dòng sẵn có trong file. `rows/add` KHÔNG kế thừa định
 * dạng cột Ngày (cột số tiền thì có) — không vá lại thì ô hiện số serial thô
 * "46242". Kiểm chứng ở BƯỚC 0, xem docs/SPIKE-RESULT.md.
 */
const DATE_FORMAT = 'd-mmm';

const addRow = async (env: Env, year: number, table: string, values: unknown[]) =>
  (await graphFetch(env, `${tbl(env, year, table)}/rows/add`, {
    method: 'POST',
    body: JSON.stringify({ values: [values] }),
  })) as { index?: number };

/** Nối một dòng vào cuối bảng. Trả về chỉ số dòng (0-based) để vá định dạng ngày. */
export async function appendRow(
  env: Env, year: number, table: string, values: RowValues,
): Promise<number> {
  const r = await addRow(env, year, table, values);
  if (typeof r.index !== 'number') throw new Error('Graph không trả về index của dòng vừa thêm');
  return r.index;
}

/**
 * Vá định dạng cột Ngày cho dòng vừa thêm.
 *
 * `null` ở hai cột kia để giữ nguyên định dạng sẵn có — cột số tiền đã có định
 * dạng tiền tệ VND. Tách khỏi `appendRow` để chạy song song với ghi D1 và log:
 * nó chỉ đổi `numberFormat`, không đụng tới dữ liệu ô.
 */
export async function fixDateFormat(
  env: Env, year: number, table: string, index: number,
): Promise<void> {
  await graphFetch(env, `${tbl(env, year, table)}/rows/itemAt(index=${index})/range`, {
    method: 'PATCH',
    body: JSON.stringify({ numberFormat: [[null, DATE_FORMAT, null]] }),
  });
}

/**
 * Sắp bảng theo cột Ngày tăng dần. Sắp ổn định: cùng ngày giữ thứ tự cũ, định dạng ô đi
 * theo dòng. `key` là chỉ số cột TRONG BẢNG (`DATE_COL`) — xem docs/SPIKE-SORT-RESULT.md.
 *
 * Sau lệnh này chỉ số dòng cũ không còn trỏ đúng dòng nữa: mọi lệnh theo chỉ số
 * (`fixDateFormat`) phải xong trước.
 */
export async function sortTableByDate(env: Env, year: number, table: string): Promise<void> {
  await graphFetch(env, `${tbl(env, year, table)}/sort/apply`, {
    method: 'POST',
    body: JSON.stringify({ fields: [{ key: DATE_COL, ascending: true }] }),
  });
}

/** Thêm một dòng trống (ba ô null) vào cuối bảng. */
export async function appendBlankRow(env: Env, year: number, table: string): Promise<void> {
  await addRow(env, year, table, Array<null>(ROW_WIDTH).fill(null));
}

/** Thay cả ba ô của một dòng; định dạng ô giữ nguyên. */
export async function updateRow(
  env: Env, year: number, table: string, index: number, values: RowValues,
): Promise<void> {
  await graphFetch(env, `${tbl(env, year, table)}/rows/itemAt(index=${index})/range`, {
    method: 'PATCH', body: JSON.stringify({ values: [values] }),
  });
}

/** Thay số tiền của một dòng. `null` ở hai ô kia: Graph giữ nguyên mô tả và ngày. */
export async function updateAmount(
  env: Env, year: number, table: string, index: number, amount: number,
): Promise<void> {
  await graphFetch(env, `${tbl(env, year, table)}/rows/itemAt(index=${index})/range`, {
    method: 'PATCH',
    body: JSON.stringify({ values: [[null, null, amount]] }),
  });
}

export async function deleteRow(env: Env, year: number, table: string, index: number): Promise<void> {
  await graphFetch(env, `${tbl(env, year, table)}/rows/itemAt(index=${index})`, { method: 'DELETE' });
}

/**
 * Đọc mọi dòng dữ liệu của bảng trong một lệnh gọi (không gồm dòng tiêu đề).
 * Chỉ số trong mảng trả về chính là chỉ số dòng của `rows/itemAt` / `deleteRow`.
 * Không đọc được thì ném, để phân biệt với bảng rỗng và để người gọi biết vì sao.
 */
export async function readTableRows(env: Env, year: number, table: string): Promise<unknown[][]> {
  const r = (await graphFetch(
    env, `${tbl(env, year, table)}/dataBodyRange?$select=values`,
  )) as { values?: unknown[][] };
  if (!r.values) throw new Error(`Graph không trả về các dòng của bảng ${table}`);
  return r.values;
}

/**
 * Đọc toàn bộ vùng đã dùng của một sheet trong đúng một lệnh gọi.
 * Dùng usedRange chứ không phải vùng cố định: bảng `other` tăng ~50 dòng mỗi
 * tháng nên biên dưới của sheet trôi liên tục.
 */
export async function readSheet(env: Env, year: number, sheet: string): Promise<SheetData> {
  return readSheetOf(env, itemId(env, year), sheet);
}

/** Như `readSheet` nhưng nhận thẳng id file — dùng cho bản sao lưu, vốn không thuộc năm nào. */
export async function readSheetOf(env: Env, id: string, sheet: string): Promise<SheetData> {
  const r = (await graphFetch(
    env,
    `${workbook(id)}/worksheets('${encodeURIComponent(sheet)}')` +
    `/usedRange(valuesOnly=true)?$select=address,values`,
  )) as { address: string; values: unknown[][] };
  return { address: r.address, values: r.values ?? [] };
}

/**
 * Đọc một vùng CỐ ĐỊNH.
 *
 * Dùng cho sheet `Note`: `usedRange` của nó bắt đầu ở E4 nên chỉ số cột không ổn
 * định, còn `A1:Z50` thì cột A luôn là chỉ số 0. `Note` là sheet cấu hình, không
 * dài ra theo thời gian như sheet tháng, nên vùng cố định là đủ.
 */
export async function readRange(
  env: Env, year: number, sheet: string, address: string,
): Promise<SheetData> {
  const r = (await graphFetch(
    env,
    `${item(env, year)}/worksheets('${encodeURIComponent(sheet)}')` +
    `/range(address='${address}')?$select=address,values`,
  )) as { address: string; values: unknown[][] };
  return { address: r.address, values: r.values ?? [] };
}

/**
 * Đọc sheet mà không mở phiên ghi: phiên ghi có thể làm OneDrive coi file là vừa bị sửa. Vẫn có
 * giới hạn thời gian như mọi lệnh chạy lúc giữ khoá Excel.
 */
export const readSheetOnly = (env: Env, year: number, sheet: string): Promise<SheetData> =>
  readSheet({ ...env, EXCEL_SESSIONS: new Map([[item(env, year), null]]) }, year, sheet);

/** Dấu của nội dung file: file đổi thì dấu đổi. Rẻ hơn nhiều so với đọc một sheet. */
export async function readContentTag(env: Env, year: number): Promise<string> {
  const r = (await graphFetch(
    env, `/me/drive/items/${itemId(env, year)}?$select=cTag,lastModifiedDateTime`,
  )) as { cTag?: string; lastModifiedDateTime?: string };
  const tag = r.cTag ?? r.lastModifiedDateTime;
  if (!tag) throw new Error('Graph không trả về dấu nội dung của file');
  return tag;
}
