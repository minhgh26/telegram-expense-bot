import { formatVND } from '../telegram/format';
import {
  type Canvas, createCanvas, drawText, fillRect, fitText, textWidth,
} from './canvas';

const WIDTH = 1080;
const PAD = 56;
const INNER = WIDTH - PAD * 2;

function header(cv: Canvas, title: string, subtitle: string): void {
  drawText(cv, title, PAD, 92, 46, 'text');
  drawText(cv, subtitle, PAD, 142, 28, 'muted');
}

/** Biểu đồ một tháng: mỗi nhóm một thanh ngang. `rows` đã xếp theo thứ tự muốn hiện. */
export function categoryChart(
  title: string, subtitle: string, rows: [label: string, amount: number][],
): Canvas {
  const TOP = 216;
  const ROW = 104;
  const VALUE_SIZE = 32;
  const cv = createCanvas(WIDTH, TOP + rows.length * ROW + 8);
  header(cv, title, subtitle);

  const max = Math.max(...rows.map(([, v]) => v));
  rows.forEach(([label, amount], i) => {
    const y = TOP + i * ROW;
    const value = formatVND(amount);
    const room = INNER - textWidth(value, VALUE_SIZE) - 32;
    drawText(cv, fitText(label, VALUE_SIZE, room), PAD, y, VALUE_SIZE, 'text');
    drawText(cv, value, WIDTH - PAD, y, VALUE_SIZE, 'text', 'right');
    const w = Math.max(4, Math.round(INNER * amount / max));
    fillRect(cv, PAD, y + 20, w, 28, 'bar', { side: 'right', radius: 8 });
  });
  return cv;
}

/** 850k · 7,2tr · 12tr: đủ ngắn để nằm trên đầu một cột. */
export function shortVND(n: number): string {
  if (Math.round(n / 1000) < 1000) return `${Math.round(n / 1000)}k`;
  const tr = Math.round(n / 100_000) / 10;
  return `${tr >= 100 ? Math.round(tr) : String(tr).replace('.', ',')}tr`;
}

export interface MonthColumn {
  m: number;
  /** `null` = không có số để vẽ: tháng chưa tới, hoặc chưa đọc được */
  total: number | null;
  /** Tháng chưa hết: vẽ nhạt để không nhìn nhầm là tháng tiêu ít */
  partial: boolean;
}

/** Biểu đồ một năm: 12 cột, tháng không có số để trống. */
export function yearChart(title: string, subtitle: string, months: MonthColumn[]): Canvas {
  const PLOT_TOP = 236;
  const PLOT_H = 440;
  const BASE = PLOT_TOP + PLOT_H;
  const SLOT = INNER / 12;
  const COL = 48;
  const cv = createCanvas(WIDTH, BASE + 84);
  header(cv, title, subtitle);

  const max = Math.max(...months.map((c) => c.total ?? 0));
  for (const { m, total, partial } of months) {
    const center = Math.round(PAD + SLOT * (m - 0.5));
    drawText(cv, `T${m}`, center, BASE + 44, 26, 'muted', 'center');
    if (total === null || total <= 0) continue;
    const h = Math.max(4, Math.round(PLOT_H * total / max));
    fillRect(
      cv, center - COL / 2, BASE - h, COL, h, partial ? 'pale' : 'bar', { side: 'top', radius: 8 },
    );
    drawText(cv, shortVND(total), center, BASE - h - 14, 26, 'text', 'center');
  }
  fillRect(cv, PAD, BASE, INNER, 2, 'grid');
  return cv;
}
