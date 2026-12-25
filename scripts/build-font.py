"""Sinh src/chart/font-data.ts từ font Inter Medium (giấy phép SIL OFL 1.1).

    pip install fonttools
    python3 scripts/build-font.py /đường/dẫn/Inter-Medium.otf

Chỉ cần chạy lại khi thêm ký tự hoặc đổi font. Đường viền giống nhau dùng chung một bản: "ấ"
là đường viền của "a" cộng hai dấu, nên cả bảng chữ tiếng Việt chỉ tốn vài KB.
"""
import base64
import json
import sys
from pathlib import Path

from fontTools.pens.cu2quPen import Cu2QuPen
from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.ttLib import TTFont

EM = 400
VOWELS = "aàáảãạăằắẳẵặâầấẩẫậeèéẻẽẹêềếểễệiìíỉĩịoòóỏõọôồốổỗộơờớởỡợuùúủũụưừứửữựyỳýỷỹỵđ"
CHARS = sorted(set(
    "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 .,:;%/()-+&?!'\"·…"
    + VOWELS + VOWELS.upper()
))
OUT = Path(__file__).resolve().parent.parent / "src/chart/font-data.ts"


def contours_of(glyphs, name, scale):
    """Mỗi đường viền: danh sách (x, y, nằm_trên_đường), đã làm tròn về lưới EM."""
    rec = DecomposingRecordingPen(glyphs)
    glyphs[name].draw(Cu2QuPen(rec, 1.5 / scale / 2, all_quadratic=True))
    result, current = [], []
    for op, args in rec.value:
        if op == "moveTo":
            current = [(*args[0], True)]
        elif op == "lineTo":
            current.append((*args[0], True))
        elif op == "qCurveTo":
            current += [(*p, False) for p in args[:-1]] + [(*args[-1], True)]
        elif op in ("closePath", "endPath"):
            if len(current) > 1 and current[0][:2] == current[-1][:2]:
                current.pop()
            result.append([(round(x * scale), round(y * scale), on) for x, y, on in current])
    return result


def varint(n, out):
    n = (n << 1) ^ (n >> 63)
    while n >= 0x80:
        out.append(n & 0x7F | 0x80)
        n >>= 7
    out.append(n)


def main():
    font = TTFont(sys.argv[1])
    glyphs, cmap = font.getGlyphSet(), font.getBestCmap()
    scale = EM / font["head"].unitsPerEm
    pool, blob, table = {}, bytearray(), {}
    for ch in CHARS:
        name = cmap[ord(ch)]
        entry = [round(glyphs[name].width * scale)]
        for contour in contours_of(glyphs, name, scale):
            x0, y0, _ = contour[0]
            shape = tuple((x - x0, y - y0, on) for x, y, on in contour)
            if shape not in pool:
                pool[shape] = len(pool)
                varint(len(shape), blob)
                px = py = 0
                for x, y, on in shape:
                    varint((x - px) * 2 + (0 if on else 1), blob)
                    varint(y - py, blob)
                    px, py = x, y
            entry += [pool[shape], x0, y0]
        table[ch] = entry
    glyph_text = "|".join(ch + " ".join(map(str, entry)) for ch, entry in table.items())
    OUT.write_text(f"""// SINH TỰ ĐỘNG bởi scripts/build-font.py, đừng sửa tay.
// Nét chữ: Inter Medium, Copyright 2016 The Inter Project Authors, SIL Open Font License 1.1.

/** Số đơn vị lưới trên một cỡ chữ (em). */
export const EM = {EM};

/** Kho đường viền, base64. Mỗi đường: số điểm, rồi từng điểm (dx * 2 + điểm_điều_khiển, dy) zigzag varint. */
export const CONTOURS = '{base64.b64encode(blob).decode()}';

/**
 * Mỗi ký tự một mục, cách nhau bằng "|": chính ký tự đó, bề rộng, rồi từng bộ ba
 * (số thứ tự đường viền, x, y). Để dạng chuỗi vì bản build không nén trải mảng ra mỗi số một dòng.
 */
export const GLYPHS = {json.dumps(glyph_text, ensure_ascii=False)};
""", encoding="utf-8")
    print(f"{len(table)} ký tự, {len(pool)} đường viền, {len(blob)} byte")


main()
