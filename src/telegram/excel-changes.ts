import { CATEGORIES, isCategory, sheetName } from '../config';
import type { ExcelEventDetail, PlacedRow } from '../ledger';
import { fromExcelSerial } from '../parse/date';
import { dm, esc, formatVND } from './format';

export type NetChange = Pick<ExcelEventDetail, 'from' | 'to'>;

/** Telegram từ chối tin dài hơn 4096 ký tự. */
const MAX_LINES = 10;
const MAX_DESCRIPTION = 40;

const labelOf = (r: PlacedRow) => esc(isCategory(r.category) ? CATEGORIES[r.category].label : r.category.slice(0, 40));
const nameOf = (r: PlacedRow) => esc(r.description.slice(0, MAX_DESCRIPTION)) || '(không mô tả)';
const dateOf = (r: PlacedRow) => (r.serial === null ? 'thiếu ngày' : dm(fromExcelSerial(r.serial)));
const placeOf = (r: PlacedRow) => `${sheetName(r.month)}/${r.year}, ${labelOf(r)}`;

const line = (r: PlacedRow) => `• ${nameOf(r)} · ${formatVND(r.amount)} · ${dateOf(r)} (${placeOf(r)})`;

function editLine(from: PlacedRow, to: PlacedRow): string {
  const parts = [
    ...(from.description !== to.description ? [`mô tả thành "${nameOf(to)}"`] : []),
    ...(from.amount !== to.amount ? [`${formatVND(from.amount)} → ${formatVND(to.amount)}`] : []),
    ...(from.serial !== to.serial ? [`ngày ${dateOf(from)} → ${dateOf(to)}`] : []),
    ...(from.category !== to.category ? [`${labelOf(from)} → ${labelOf(to)}`] : []),
  ];
  return `• ${nameOf(from)} · ${formatVND(from.amount)} · ${dateOf(from)}: ${parts.join(', ')}`;
}

/** Tin báo các dòng Excel đã đổi mà không phải do bot. */
export function excelChangesText(changes: NetChange[]): string {
  const section = (title: string, lines: string[]) => (lines.length ? [
    '', `<b>${title} ${lines.length} dòng</b>`, ...lines.slice(0, MAX_LINES),
    ...(lines.length > MAX_LINES ? [`… và ${lines.length - MAX_LINES} dòng nữa.`] : []),
  ] : []);
  return [
    '👀 File Excel vừa được sửa tay:',
    ...section('➕ Thêm', changes.flatMap(({ from, to }) => (!from && to ? [line(to)] : []))),
    ...section('✏️ Sửa', changes.flatMap(({ from, to }) => (from && to ? [editLine(from, to)] : []))),
    ...section('🗑 Mất', changes.flatMap(({ from, to }) => (from && !to ? [line(from)] : []))),
    '', 'Các lệnh xem đã tính theo số mới. Nếu không phải bạn sửa, bạn mở Excel xem lại nhé.',
  ].join('\n');
}
