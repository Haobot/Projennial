#!/usr/bin/env python3
"""
make-brand-icons.py —— 生成 Projennial · 年轮的品牌图标与 PWA 图标。

品牌依据：brand/projennial/BRAND-BOOK.md ·「一枚会生长的 p」
  - 深松绿底（Evergreen）
  - 象牙白外环 + 树干（外圈与树干相连，构成小写 p）
  - 苔绿中环（Moss）
  - 赭金内环（Ochre）
  - 象牙白种子（中心）
  - 32–48px 以下不使用纸纹与细线，本脚本输出的就是同一几何的扁平小尺寸版本

产出（全部入库）：
  web/icon.svg                 可缩放矢量图标（浏览器 favicon / 设置页图形）
  web/icon-192.png             PWA any（透明圆角）
  web/icon-512.png             PWA any / 桌面图标源（透明圆角）
  web/icon-maskable-512.png    PWA maskable（满版深松绿，图形落在安全区内）
  web/apple-touch-icon.png     iOS 主屏幕（180×180，满版不透明）
  web/favicon.ico              16/32/48 小尺寸简化版

用法：python tools/make-brand-icons.py
      python tools/make-icons.py        # 再由 512 源图生成 Electron .ico / 托盘图标
"""

import os
import sys
from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WEB = os.path.join(ROOT, "web")
BRAND = os.path.join(ROOT, "brand", "projennial")

# 品牌标准色（BRAND-BOOK.md · 色彩）
EVERGREEN = (18, 60, 50, 255)      # #123C32
EVERGREEN_DEEP = (14, 42, 36, 255)  # #0E2A24
EVERGREEN_LIGHT = (24, 74, 60, 255)  # #184A3C
IVORY = (244, 236, 216, 255)        # #F4ECD8
MOSS = (169, 198, 133, 255)         # #A9C685
OCHRE = (217, 169, 83, 255)         # #D9A953

# 512 设计坐标（与官方成图几何量测一致）
CX, CY = 264.4, 249.0
R_OUTER, W_OUTER = 128.3, 23.5
R_MOSS, W_MOSS = 83.3, 19.7
R_OCHRE, W_OCHRE = 44.9, 16.5
R_SEED = 16.5
STEM_X, STEM_Y1, STEM_Y2, W_STEM = 128.5, 122.0, 398.0, 41.0
CORNER_R = 116.0


def svg_text():
    """矢量源：与 PIL 输出保持同一组几何参数。"""
    return f'''<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512" role="img" aria-label="Projennial · 年轮">
  <defs>
    <radialGradient id="bg" cx="26%" cy="18%" r="105%">
      <stop offset="0" stop-color="#184A3C"/>
      <stop offset="0.58" stop-color="#123C32"/>
      <stop offset="1" stop-color="#0E2A24"/>
    </radialGradient>
  </defs>
  <rect width="512" height="512" rx="{CORNER_R}" fill="url(#bg)"/>
  <g fill="none" stroke-linecap="round">
    <circle cx="{CX}" cy="{CY}" r="{R_OUTER}" stroke="#F4ECD8" stroke-width="{W_OUTER}"/>
    <circle cx="{CX}" cy="{CY}" r="{R_MOSS}" stroke="#A9C685" stroke-width="{W_MOSS}"/>
    <circle cx="{CX}" cy="{CY}" r="{R_OCHRE}" stroke="#D9A953" stroke-width="{W_OCHRE}"/>
  </g>
  <circle cx="{CX}" cy="{CY}" r="{R_SEED}" fill="#F4ECD8"/>
  <path d="M{STEM_X} {STEM_Y1}V{STEM_Y2}" fill="none" stroke="#F4ECD8" stroke-width="{W_STEM}" stroke-linecap="round"/>
</svg>
'''


def rounded_gradient(size, radius_ratio):
    """深松绿底：轻微径向明暗，保持哑光纸感，不做高光塑料。"""
    w = h = size
    im = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    px = im.load()
    # 先画不透明渐变（RGB），再裁圆角 alpha
    rgb = Image.new("RGBA", (size, size), EVERGREEN)
    gp = rgb.load()
    cx0, cy0 = size * 0.26, size * 0.18
    maxd = size * 1.12
    for y in range(size):
        for x in range(size):
            d = ((x - cx0) ** 2 + (y - cy0) ** 2) ** 0.5 / maxd
            if d > 1:
                d = 1
            # light → base → deep
            if d < 0.58:
                k = d / 0.58
                c = tuple(round(EVERGREEN_LIGHT[i] * (1 - k) + EVERGREEN[i] * k) for i in range(3))
            else:
                k = (d - 0.58) / 0.42
                c = tuple(round(EVERGREEN[i] * (1 - k) + EVERGREEN_DEEP[i] * k) for i in range(3))
            gp[x, y] = c + (255,)
    if radius_ratio > 0:
        mask = Image.new("L", (size, size), 0)
        ImageDraw.Draw(mask).rounded_rectangle([0, 0, size - 1, size - 1], radius=round(size * radius_ratio), fill=255)
        im.paste(rgb, (0, 0), mask)
        return im
    return rgb


def draw_mark(d, s, thick=1.0):
    """按 512 设计坐标绘制 p 年轮；thick>1 用于 16/32px favicon 的加粗简化。"""
    def X(v): return v * s
    def ring(r, w, color):
        bbox = [X(CX - r - w / 2), X(CY - r - w / 2), X(CX + r + w / 2), X(CY + r + w / 2)]
        d.ellipse(bbox, outline=color, width=max(1, round(X(w * thick))))
    # 先画圆环，再画树干（同色合并成完整的 p）
    ring(R_OUTER, W_OUTER, IVORY)
    ring(R_MOSS, W_MOSS, MOSS)
    ring(R_OCHRE, W_OCHRE, OCHRE)
    d.ellipse([X(CX - R_SEED), X(CY - R_SEED), X(CX + R_SEED), X(CY + R_SEED)], fill=IVORY)
    wstem = W_STEM
    d.line([(X(STEM_X), X(STEM_Y1)), (X(STEM_X), X(STEM_Y2))], fill=IVORY, width=max(1, round(X(wstem * thick))))
    rr = X(wstem * thick) / 2
    for yy in (STEM_Y1, STEM_Y2):
        d.ellipse([X(STEM_X) - rr, X(yy) - rr, X(STEM_X) + rr, X(yy) + rr], fill=IVORY)


def render(size, radius_ratio=0.0, supersample=4, thick=1.0, transparent_bg=False):
    """渲染 PNG。默认满版不透明；transparent_bg=True 输出透明圆角（any 图标）。"""
    s = size * supersample
    scale = s / 512.0
    if transparent_bg:
        bg = rounded_gradient(s, CORNER_R / 512.0)
    else:
        bg = rounded_gradient(s, radius_ratio)
    d = ImageDraw.Draw(bg)
    draw_mark(d, scale, thick)
    return bg.resize((size, size), Image.LANCZOS)


def render_tiny(size=256):
    """fevicon 简化版：加粗环与树干、种子点略大，去掉细线，保证 16–32px 可辨。"""
    s = size * 4
    scale = s / 512.0
    bg = rounded_gradient(s, CORNER_R / 512.0)
    d = ImageDraw.Draw(bg)
    # 更粗的环，仍保持 外圈象牙白 / 中圈苔绿 / 内圈赭金 / 中心象牙白种子 的顺序
    def ring(r, w, color):
        bbox = [(CX - r - w / 2) * scale, (CY - r - w / 2) * scale, (CX + r + w / 2) * scale, (CY + r + w / 2) * scale]
        d.ellipse(bbox, outline=color, width=round(w * scale))
    ring(122, 32, IVORY)
    ring(82, 28, MOSS)
    ring(45, 24, OCHRE)
    d.ellipse([(CX - 22) * scale, (CY - 22) * scale, (CX + 22) * scale, (CY + 22) * scale], fill=IVORY)
    ws = 48
    d.line([(STEM_X * scale, 123 * scale), (STEM_X * scale, 397 * scale)], fill=IVORY, width=round(ws * scale))
    rr = ws * scale / 2
    for yy in (123, 397):
        d.ellipse([STEM_X * scale - rr, yy * scale - rr, STEM_X * scale + rr, yy * scale + rr], fill=IVORY)
    return bg.resize((size, size), Image.LANCZOS)


def main():
    os.makedirs(WEB, exist_ok=True)
    with open(os.path.join(WEB, "icon.svg"), "w", encoding="utf-8", newline="\n") as f:
        f.write(svg_text())
    print("已生成  : web/icon.svg")

    render(512, transparent_bg=True).save(os.path.join(WEB, "icon-512.png"))
    render(192, transparent_bg=True).save(os.path.join(WEB, "icon-192.png"))
    render(512, radius_ratio=0.0).save(os.path.join(WEB, "icon-maskable-512.png"))
    render(180, radius_ratio=0.0).save(os.path.join(WEB, "apple-touch-icon.png"))
    print("已生成  : icon-192.png / icon-512.png / icon-maskable-512.png / apple-touch-icon.png")

    tiny = render_tiny(256)
    tiny.save(os.path.join(WEB, "favicon.ico"), format="ICO", sizes=[(48, 48), (32, 32), (16, 16)])
    print("已生成  : web/favicon.ico (48/32/16 简化加粗版)")

    if os.path.isdir(BRAND):
        print("品牌依据: brand/projennial/BRAND-BOOK.md；图标为矢量几何的本地重绘（非直接裁切 AI 成图）")


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        sys.exit("生成失败：" + str(e))
