import { BACKUP_FOLDER } from '../graph/backup';
import type { SimilarResult } from '../ai/same-purchase';
import type { DuplicateGroup, DuplicateRow } from '../graph/duplicates';
import { fromExcelSerial } from '../parse/date';
import { dm, esc, formatVND } from './format';

export interface DuplicateReport {
  fresh: DuplicateGroup[];
  /** Số nhóm đã có trong bản sao lưu trước, tức đã báo rồi */
  reported: number;
  /** Các cặp khác mô tả mà AI cho là cùng một khoản */
  similar: SimilarResult;
}

/** Telegram từ chối tin dài hơn 4096 ký tự. */
const MAX_GROUPS = 12;
const MAX_PAIRS = 8;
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

const NEVER_DELETES = 'Bot không xoá dòng nào. Nếu trùng thật, bạn xoá tay trong Excel.';

function similarLines({ pairs, note }: SimilarResult): string[] {
  const lines = pairs.slice(0, MAX_PAIRS).map(([a, b]) => {
    const name = (g: DuplicateGroup) => `"${esc(g.description.slice(0, MAX_DESCRIPTION))}"`;
    return `• ${dm(fromExcelSerial(a.serial))} · ${formatVND(a.amount)}: ${name(a)} và ${name(b)}\n`
      + `   ${places([...a.rows, ...b.rows])}`;
  });
  return [
    ...(lines.length ? ['', '🤖 <b>AI đoán là cùng một khoản</b>, ghi hai kiểu:', ...lines] : []),
    ...(pairs.length > MAX_PAIRS ? [`… và ${pairs.length - MAX_PAIRS} cặp nữa.`] : []),
    ...(note ? ['', `🤖 ${note}`] : []),
  ];
}

function duplicateLines(months: string[], report: DuplicateReport | null): string[] {
  if (!report) return ['⚠️ Chưa đối chiếu được dòng trùng. Gửi /saoluu để thử lại.'];
  const { fresh, reported, similar } = report;
  const scope = months.map((m) => m.toLowerCase()).join(' và ');
  const old = reported ? [`Còn ${reported} nhóm đã báo lần trước, gửi /saoluu để xem lại.`] : [];
  const ai = similarLines(similar);
  if (!fresh.length) {
    return [
      `🔍 Không có dòng nghi trùng y hệt${reported ? ' mới' : ''} trong ${scope}.`, ...old, ...ai,
      ...(similar.pairs.length ? [NEVER_DELETES] : []),
    ];
  }
  return [
    `🔍 <b>${fresh.length} nhóm dòng nghi trùng</b> trong ${scope}:`,
    ...fresh.slice(0, MAX_GROUPS).map((g) =>
      `• ${dm(fromExcelSerial(g.serial))} · ${esc(g.description.slice(0, MAX_DESCRIPTION))} · `
      + `${formatVND(g.amount)} × ${g.rows.length}\n   ${places(g.rows)}`),
    ...(fresh.length > MAX_GROUPS ? [`… và ${fresh.length - MAX_GROUPS} nhóm nữa.`] : []),
    ...old,
    ...ai,
    NEVER_DELETES,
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
