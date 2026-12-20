#!/usr/bin/env python3
"""
make-icons.py —— 从 Projennial · 年轮品牌图标生成 Electron 打包所需的多尺寸图标。

源图：
  web/icon-512.png   圆角、透明外沿的深松绿底年轮 p 图标（由 tools/make-brand-icons.py 生成）
  web/favicon.ico    32–48px 以下使用的加粗简化几何（细环在小尺寸会糊）

产出：
  desktop/build/icon.ico   多尺寸（256/128/64/48/32/16）—— 安装包、exe、窗口、任务栏
  desktop/build/tray.ico   托盘专用（32/16）—— 燕麦纸浅底 + 深松绿图标，深/浅任务栏都可辨
  desktop/build/icon-256.png

用法：python tools/make-brand-icons.py && python tools/make-icons.py
"""

import os
import sys

try:
    from PIL import Image, ImageDraw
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


OAT = (243, 237, 223, 255)  # #F3EDDF 燕麦纸


def add_oat_backing_for_tray(im):
    """
    托盘图标要同时在深色与浅色任务栏上可辨。
    做法：垫一层燕麦纸色圆角底，把深松绿年轮图标缩进 14% 叠在上面 ——
    浅色任务栏上靠深松绿主体，深色任务栏上靠燕麦纸外沿。
    """
    w, h = im.size
    base = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    ImageDraw.Draw(base).rounded_rectangle([0, 0, w - 1, h - 1], radius=round(w * 0.24), fill=OAT)
    inner_size = max(1, round(w * 0.84))
    inner = im.resize((inner_size, inner_size), Image.LANCZOS)
    off = (w - inner_size) // 2
    base.alpha_composite(inner, (off, off))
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

    # ---- 托盘图标：小尺寸优先用加粗简化几何（favicon.ico），再垫燕麦纸底 ----
    tray_src = src
    favicon = os.path.join(ROOT, "web", "favicon.ico")
    if os.path.exists(favicon):
        try:
            tray_src = Image.open(favicon).convert("RGBA")
            print(f"托盘源  : web/favicon.ico（简化加粗版 {tray_src.size[0]}px）")
        except Exception as e:
            print(f"托盘源  : 回退到 icon-512.png（读取 favicon.ico 失败：{e}）")
    tray = add_oat_backing_for_tray(tray_src)
    note = "燕麦纸圆角底 + 深松绿年轮图标，深/浅任务栏均可辨"
    tray.save(os.path.join(OUT, "tray.ico"), format="ICO",
              sizes=[(s, s) for s in TRAY_SIZES])
    print(f"已生成  : tray.ico ({'/'.join(map(str, TRAY_SIZES))}) —— {note}")


if __name__ == "__main__":
    main()
