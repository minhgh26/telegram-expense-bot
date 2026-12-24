import { WORKBOOK_YEAR } from '../config';
import type { Env } from '../env';

/** Id file của một năm, `null` nếu chưa có file cho năm đó. Mỗi năm là một file riêng. */
export function workbookIdOf(env: Env, year: number): string | null {
  if (year === WORKBOOK_YEAR) return env.DRIVE_ITEM_ID;
  return env[`DRIVE_ITEM_ID_${year}`]?.trim() || null;
}

export const hasWorkbook = (env: Env, year: number): boolean => workbookIdOf(env, year) !== null;

export const missingWorkbookText = (year: number): string =>
  `Bot chưa có file Excel cho năm ${year}.`;
