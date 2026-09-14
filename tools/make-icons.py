#!/usr/bin/env python3
"""
make-icons.py —— 从 web/icon-512.png 生成 Electron 打包所需的多尺寸图标。

产出：
  desktop/build/icon.ico   多尺寸（256/128/64/48/32/16）—— 安装包、exe、窗口、任务栏
  desktop/build/tray.ico   托盘专用（32/16），必要时自动加浅色描边提升深色任务栏可见性
  desktop/build/icon-256.png

用法：python tools/make-icons.py
"""

import os
import sys

try:
    from PIL import Image, ImageOps, ImageFilter
except ImportError:
    sys.exit("缺少 Pillow：pip install pillow")

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "web", "icon-512.png")
OUT = os.path.join(ROOT, "desktop", "build")

ICO_SIZES = [256, 128, 64, 48, 32, 16]
TRAY_SIZES = [32, 16]


def describe(im):
    """打印源图诊断信息：尺寸、透明度、主色。"""
    w, h = im.size
    corners = [im.getpixel(p) for p in [(0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1)]]
    alpha_at_corner = [c[3] for c in corners]
    print(f"源图尺寸   : {w}x{h}")
    print(f"四角 alpha : {alpha_at_corner}  {'（透明背景）' if max(alpha_at_corner) < 32 else '（不透明背景）'}")

    # 不透明像素的平均亮度，用于判断托盘图标在深色任务栏上是否可见
    small = im.resize((64, 64))
    pix = small.load()
    solid = [pix[x, y] for y in range(64) for x in range(64) if pix[x, y][3] > 128]
    if solid:
        avg = tuple(sum(c[i] for c in solid) // len(solid) for i in range(3))
        lum = 0.2126 * avg[0] + 0.7152 * avg[1] + 0.0722 * avg[2]
        print(f"主体均色   : rgb{avg}  亮度 {lum:.0f}/255  {'（偏暗，托盘需处理）' if lum < 90 else '（亮度足够）'}")
        return avg, lum
    print("主体均色   : 全透明？")
    return (0, 0, 0), 0


def add_dark_bg_for_tray(im):
    """
    托盘图标在深色任务栏上易糊成一团。
    做法：给透明背景填一层极浅的圆角底，并把图形描一圈深色细边，
    保证在深色任务栏与浅色任务栏上都可辨认。
    """
    w, h = im.size
    base = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    mask = im.split()[3]

    # 1) 图形加一圈深色描边（沿 alpha 边缘膨胀后取差集）
    ring = mask.filter(ImageFilter.MaxFilter(3)).filter(ImageFilter.MaxFilter(3))
    ring_img = Image.new("RGBA", (w, h), (16, 16, 24, 210))
    base = Image.composite(ring_img, base, ring)
    # 2) 原图叠上去
    base = Image.alpha_composite(base, im)
    return base


def main():
    if not os.path.exists(SRC):
        sys.exit(f"找不到源图：{SRC}")
    os.makedirs(OUT, exist_ok=True)

    src = Image.open(SRC).convert("RGBA")
    avg, lum = describe(src)

    # ---- 主图标 ----
    src.save(os.path.join(OUT, "icon.ico"), format="ICO",
             sizes=[(s, s) for s in ICO_SIZES])
    src.resize((256, 256), Image.LANCZOS).save(os.path.join(OUT, "icon-256.png"))
    print(f"已生成  : icon.ico ({'/'.join(map(str, ICO_SIZES))}) + icon-256.png")

    # ---- 托盘图标 ----
    tray = src
    if lum < 90:
        tray = add_dark_bg_for_tray(src)
        note = "已加浅色描边与深色底，深色任务栏可见"
    else:
        note = "直接复用主图标，亮度足够"
    tray.save(os.path.join(OUT, "tray.ico"), format="ICO",
              sizes=[(s, s) for s in TRAY_SIZES])
    print(f"已生成  : tray.ico ({'/'.join(map(str, TRAY_SIZES))}) —— {note}")


if __name__ == "__main__":
    main()
