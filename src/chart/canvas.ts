import { CONTOURS, EM, GLYPHS } from './font-data';

/**
 * Vẽ ảnh ngay trong Worker: số liệu chi tiêu không rời bot tới dịch vụ vẽ ảnh nào.
 * Mỗi điểm ảnh là một số thứ tự màu; mỗi màu có `LEVELS` bậc đậm nhạt trên nền trắng để khử răng cưa.
 */
type RGB = readonly [number, number, number];

const INKS = {
  text:  [0x19, 0x19, 0x19],
  muted: [0x66, 0x66, 0x66],
  bar:   [0x25, 0x7d, 0xe0],
  pale:  [0x9d, 0xc8, 0xf7],
  grid:  [0xd9, 0xd9, 0xd9],
} as const satisfies Record<string, RGB>;

export type Ink = keyof typeof INKS;

const LEVELS = 16;
const INK_NAMES = Object.keys(INKS) as Ink[];

export interface Canvas { width: number; height: number; pixels: Uint8Array }

export const createCanvas = (width: number, height: number): Canvas =>
  ({ width, height, pixels: new Uint8Array(width * height) });

const inkBase = (ink: Ink) => INK_NAMES.indexOf(ink) * LEVELS;

/** Bảng màu cho PNG. Bậc 0 của mọi màu là nền trắng. */
export const palette = (): Uint8Array => new Uint8Array(INK_NAMES.flatMap((name) =>
  Array.from({ length: LEVELS }, (_, level) =>
    INKS[name].map((c) => Math.round(255 + (c - 255) * level / (LEVELS - 1)))).flat()));

/** Hình chữ nhật có toạ độ nguyên; `roundTop` / `roundRight` bo hai góc ở đầu mang số liệu. */
export function fillRect(
  cv: Canvas, x: number, y: number, w: number, h: number, ink: Ink,
  round: { side: 'top' | 'right'; radius: number } | null = null,
): void {
  const base = inkBase(ink);
  const r = round ? Math.min(round.radius, w, h, (round.side === 'top' ? w : h) / 2) : 0;
  for (let j = 0; j < h; j++) {
    const row = (y + j) * cv.width + x;
    cv.pixels.fill(base + LEVELS - 1, row, row + w);
  }
  // Mỗi ô góc: khoảng cách tới tâm cung tròn quyết định độ phủ.
  for (let j = 0; j < Math.ceil(r); j++) {
    for (let i = 0; i < Math.ceil(r); i++) {
      const cover = Math.min(1, Math.max(0, r + 0.5 - Math.hypot(r - i - 0.5, r - j - 0.5)));
      const value = base + Math.round(cover * (LEVELS - 1));
      const corners = round!.side === 'top'
        ? [[x + i, y + j], [x + w - 1 - i, y + j]]
        : [[x + w - 1 - i, y + j], [x + w - 1 - i, y + h - 1 - j]];
      for (const [px, py] of corners) cv.pixels[py! * cv.width + px!] = value;
    }
  }
}

// ── Chữ ───────────────────────────────────────────────────────────────────

/**
 * Đường viền đã duỗi thành các đoạn thẳng: x0, y0, x1, y1, ... (đơn vị lưới, y hướng lên).
 * Chỉ duỗi những đường thật sự dùng tới: Worker gói miễn phí chỉ có khoảng 10ms CPU mỗi tin.
 */
let outlines: ((id: number) => number[]) | null = null;

function openOutlines(): (id: number) => number[] {
  const raw = atob(CONTOURS);
  let at = 0;
  const next = () => {
    let n = 0;
    let shift = 0;
    let b: number;
    do { b = raw.charCodeAt(at++); n |= (b & 0x7f) << shift; shift += 7; } while (b & 0x80);
    return (n >>> 1) ^ -(n & 1);
  };
  const offsets: number[] = [];
  while (at < raw.length) {
    offsets.push(at);
    for (let left = next() * 2; left > 0; at++) if (raw.charCodeAt(at) < 0x80) left -= 1;
  }
  const cache = new Map<number, number[]>();
  return (id) => {
    const known = cache.get(id);
    if (known) return known;
    at = offsets[id]!;
    const count = next();
    let x = 0;
    let y = 0;
    const line = flatten(Array.from({ length: count }, () => {
      const dx = next();
      x += dx >> 1;
      y += next();
      return { x, y, control: (dx & 1) === 1 };
    }));
    cache.set(id, line);
    return line;
  };
}

/** Cong bậc hai kiểu TrueType: giữa hai điểm điều khiển liền nhau có một điểm ngầm trên đường. */
function flatten(points: { x: number; y: number; control: boolean }[]): number[] {
  const STEPS = 4;
  let { x, y } = points[0]!;
  const line = [x, y];
  for (let i = 1; i <= points.length; i++) {
    const p = points[i % points.length]!;
    if (!p.control) { ({ x, y } = p); line.push(x, y); continue; }
    const q = points[(i + 1) % points.length]!;
    const end = q.control ? { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 } : q;
    for (let s = 1; s <= STEPS; s++) {
      const t = s / STEPS;
      const u = 1 - t;
      line.push(u * u * x + 2 * u * t * p.x + t * t * end.x, u * u * y + 2 * u * t * p.y + t * t * end.y);
    }
    ({ x, y } = end);
    if (!q.control) i += 1;
  }
  return line;
}

let glyphs: Map<string, number[]> | null = null;

const openGlyphs = () => new Map(GLYPHS.split('|').map((entry): [string, number[]] =>
  [entry[0]!, entry.slice(1).split(' ').map(Number)]));

/** Ký tự ngoài bộ chữ (emoji, chữ lạ) hiện thành dấu hỏi. */
function glyphsOf(s: string): number[][] {
  const table = (glyphs ??= openGlyphs());
  return [...s.normalize('NFC')].map((ch) => table.get(ch) ?? table.get('?')!);
}

export const textWidth = (s: string, size: number): number =>
  glyphsOf(s).reduce((sum, g) => sum + g[0]!, 0) * size / EM;

/** Cắt bớt cho vừa bề rộng, thêm dấu ba chấm. */
export function fitText(s: string, size: number, maxWidth: number): string {
  if (textWidth(s, size) <= maxWidth) return s;
  const chars = [...s.normalize('NFC')];
  while (chars.length && textWidth(`${chars.join('').trimEnd()}…`, size) > maxWidth) chars.pop();
  return `${chars.join('').trimEnd()}…`;
}

/** `y` là đường chân chữ. */
export function drawText(
  cv: Canvas, s: string, x: number, y: number, size: number, ink: Ink,
  align: 'left' | 'center' | 'right' = 'left',
): void {
  outlines ??= openOutlines();
  const scale = size / EM;
  const width = textWidth(s, size);
  let penX = x - (align === 'right' ? width : align === 'center' ? width / 2 : 0);

  // Vùng nháp ôm vừa dòng chữ, dư chỗ cho dấu thanh ở trên và nét móc ở dưới.
  const left = Math.floor(penX) - 2;
  const top = Math.floor(y - size * 1.2);
  const w = Math.ceil(width) + 6;
  const h = Math.ceil(size * 1.6);
  const acc = new Float32Array(w * h + 2);

  for (const g of glyphsOf(s)) {
    for (let i = 1; i < g.length; i += 3) {
      const line = outlines(g[i]!);
      const ox = penX + g[i + 1]! * scale - left;
      const oy = y - g[i + 2]! * scale - top;
      for (let k = 2; k < line.length; k += 2) {
        addEdge(
          acc, w, h, ox + line[k - 2]! * scale, oy - line[k - 1]! * scale,
          ox + line[k]! * scale, oy - line[k + 1]! * scale,
        );
      }
    }
    penX += g[0]! * scale;
  }

  const base = inkBase(ink);
  for (let j = 0; j < h; j++) {
    const py = top + j;
    let sum = 0;
    for (let i = 0; i < w; i++) {
      sum += acc[j * w + i]!;
      const level = Math.round(Math.min(1, Math.abs(sum)) * (LEVELS - 1));
      const px = left + i;
      if (level && px >= 0 && px < cv.width && py >= 0 && py < cv.height) {
        cv.pixels[py * cv.width + px] = base + level;
      }
    }
  }
}

/**
 * Cộng diện tích có dấu của một cạnh vào vùng nháp; cộng dồn từng hàng từ trái sang phải
 * sẽ ra độ phủ chính xác của mỗi điểm ảnh.
 */
function addEdge(
  acc: Float32Array, w: number, h: number, x0: number, y0: number, x1: number, y1: number,
): void {
  if (y0 === y1) return;
  const dir = y0 < y1 ? 1 : -1;
  if (dir < 0) { [x0, y0, x1, y1] = [x1, y1, x0, y0]; }
  const slope = (x1 - x0) / (y1 - y0);
  for (let row = Math.max(0, Math.floor(y0)); row < Math.min(h, Math.ceil(y1)); row++) {
    const ya = Math.max(y0, row);
    const yb = Math.min(y1, row + 1);
    const d = (yb - ya) * dir;
    const xa = x0 + (ya - y0) * slope;
    const xb = x0 + (yb - y0) * slope;
    const lo = Math.min(xa, xb);
    const hi = Math.max(xa, xb);
    const from = Math.floor(lo);
    const to = Math.max(from + 1, Math.ceil(hi));
    // Phần diện tích nằm bên phải cạnh, tính đến hết cột i.
    let before = 0;
    for (let i = from; i < to; i++) {
      const a = Math.max(lo, i);
      const b = Math.min(hi, i + 1);
      const span = hi - lo;
      const crossed = span < 1e-6 ? 1 : (b - lo) / span;
      const crossedBefore = span < 1e-6 ? 0 : (a - lo) / span;
      const cover = d * (crossedBefore + (crossed - crossedBefore) * (i + 1 - (a + b) / 2));
      acc[row * w + i]! += cover - before;
      before = cover;
    }
    acc[row * w + to]! += d - before;
  }
}
