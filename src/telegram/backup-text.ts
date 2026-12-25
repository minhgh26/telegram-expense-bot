import { BACKUP_FOLDER } from '../graph/backup';
import type { DuplicateGroup, DuplicateRow } from '../graph/duplicates';
import { serialDate } from '../parse/date';
import { dm, esc, formatVND } from './format';

export interface DuplicateReport {
  fresh: DuplicateGroup[];
  /** Số nhóm đã có trong bản sao lưu trước, tức đã báo rồi */
  reported: number;
}

/** Telegram từ chối tin dài hơn 4096 ký tự. */
const MAX_GROUPS = 12;
const MAX_DESCRIPTION = 40;

/** "Tháng 12, Linh tinh: dòng 8, 9" — gộp các dòng cùng sheet cùng nhóm. */
function places(rows: DuplicateRow[]): string {
  const byPlace = new Map<string, number[]>();
  for (const r of rows) {
    const place = r.category ? `${r.sheet}, ${r.category.slice(0, MAX_DESCRIPTION)}` : r.sheet;
    byPlace.set(place, [...(byPlace.get(place) ?? []), r.row]);
  }
  return [...byPlace].map(([place, nums]) => `${esc(place)}: dòng ${nums.join(', ')}`).join('; ');
}

function duplicateLines(months: string[], report: DuplicateReport | null): string[] {
  if (!report) return ['⚠️ Chưa đối chiếu được dòng trùng. Gửi /saoluu để thử lại.'];
  const { fresh, reported } = report;
  const scope = months.map((m) => m.toLowerCase()).join(' và ');
  const old = reported ? [`Còn ${reported} nhóm đã báo lần trước, gửi /saoluu để xem lại.`] : [];
  if (!fresh.length) {
    return [`🔍 Không có dòng nghi trùng${reported ? ' mới' : ''} trong ${scope}.`, ...old];
  }
  return [
    `🔍 <b>${fresh.length} nhóm dòng nghi trùng</b> trong ${scope}:`,
    ...fresh.slice(0, MAX_GROUPS).map((g) =>
      `• ${dm(serialDate(g.serial))} · ${esc(g.description.slice(0, MAX_DESCRIPTION))} · `
      + `${formatVND(g.amount)} × ${g.rows.length}\n   ${places(g.rows)}`),
    ...(fresh.length > MAX_GROUPS ? [`… và ${fresh.length - MAX_GROUPS} nhóm nữa.`] : []),
    ...old,
    'Bot không xoá dòng nào. Nếu trùng thật, bạn xoá tay trong Excel.',
  ];
}

export function backupText(
  names: string[], months: string[], report: DuplicateReport | null, warnings: string[],
): string {
  return [
    `🗄 <b>Đã sao lưu</b> vào thư mục "${BACKUP_FOLDER}" trên OneDrive:`,
    ...names.map((n) => `• ${esc(n)}`),
    ...warnings.map((w) => `⚠️ ${w}`),
    '',
    ...duplicateLines(months, report),
  ].join('\n');
}

export const backupFailedText = (hint: string): string => `⚠️ Chưa sao lưu được file Excel. ${hint}`;
