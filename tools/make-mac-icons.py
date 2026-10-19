#!/usr/bin/env python3
"""
make-mac-icons.py —— 生成 macOS 打包所需的图标资源。

设计源 = web/icon.svg（紫色圆角方块 + 三条白色横线 + 白点）。
不用 sips 把 512 图放大到 1024（放大必糊），而是按矢量几何在目标分辨率下重绘、
每个尺寸各自超采样后缩回，边缘干净。

产出（均入库，electron-builder 打包时直接使用）：
  desktop/build/icon.icns               应用图标（16/32/64/128/256/512/1024 全尺寸）
  desktop/build/trayTemplate.png        菜单栏模板图标 16x16（黑色 + alpha）
  desktop/build/trayTemplate@2x.png     菜单栏模板图标 32x32

用法：python3 tools/make-mac-icons.py
依赖：Pillow + numpy；iconutil / sips 为 macOS 自带（生成 icns 那一步需要 iconutil）。
"""

import os
import shutil
import subprocess
import sys
import tempfile

try:
    from PIL import Image, ImageDraw
    import numpy as np
except ImportError as e:  # pragma: no cover
    sys.exit("缺少依赖（Pillow / numpy）：%s" % e)

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "desktop", "build")
TMP = tempfile.mkdtemp(prefix="pm-mac-icons-")

# 设计稿坐标系：512 x 512（与 web/icon.svg 的 viewBox 一致）
CANVAS = 512
CORNER_RADIUS = 112
BAR_WIDTH = 40
BARS = [
    ((148, 168), (364, 168)),
    ((148, 256), (364, 256)),
    ((148, 344), (288, 344)),
]
DOT = (320, 344, 26)
GRAD_FROM = (139, 109, 255)   # #8B6DFF
GRAD_TO = (91, 63, 224)       # #5B3FE0


def _gradient(size):
    """对角线性渐变（左上 -> 右下），返回 RGB。"""
    y, x = np.mgrid[0:size, 0:size].astype(np.float32)
    t = (x + y) / (2 * (size - 1))
    arr = np.empty((size, size, 3), dtype=np.uint8)
    for i in range(3):
        arr[:, :, i] = np.round(GRAD_FROM[i] + (GRAD_TO[i] - GRAD_FROM[i]) * t).astype(np.uint8)
    return Image.fromarray(arr, "RGB")


def _capsule(draw, p1, p2, width, fill):
    """圆头线段：先画线，再在两端补圆（Pillow 的 line 没有 round cap）。"""
    draw.line([p1, p2], fill=fill, width=int(round(width)))
    r = width / 2.0
    for cx, cy in (p1, p2):
        draw.ellipse([cx - r, cy - r, cx + r, cy + r], fill=fill)


def draw_app_icon(size):
    """按几何重绘应用图标。先 4x 超采样再缩回，避免锯齿。"""
    ss = size * (4 if size <= 256 else 2)
    f = ss / float(CANVAS)

    # 1) 圆角矩形遮罩 + 渐变底
    mask = Image.new("L", (ss, ss), 0)
    md = ImageDraw.Draw(mask)
    md.rounded_rectangle([0, 0, ss - 1, ss - 1], radius=int(round(CORNER_RADIUS * f)), fill=255)
    icon = _gradient(ss).convert("RGBA")
    icon.putalpha(mask)

    # 2) 白色横线（圆头）
    layer = Image.new("RGBA", (ss, ss), (0, 0, 0, 0))
    ld = ImageDraw.Draw(layer)
    white = (255, 255, 255, 255)
    for (x1, y1), (x2, y2) in BARS:
        _capsule(ld, (x1 * f, y1 * f), (x2 * f, y2 * f), BAR_WIDTH * f, white)

    # 3) 右下白点（opacity 0.95）
    cx, cy, r = DOT
    ld.ellipse([(cx - r) * f, (cy - r) * f, (cx + r) * f, (cy + r) * f], fill=(255, 255, 255, 242))

    icon = Image.alpha_composite(icon, layer)
    return icon.resize((size, size), Image.LANCZOS)


def draw_tray_template(size):
    """
    macOS 菜单栏模板图标：只用 alpha 通道（系统会按亮/暗色自动反色）。
    三级横线 + 端点白点，1:1 复用品牌图形。
    """
    base = 24.0
    ss = size * 8
    f = ss / base
    layer = Image.new("L", (ss, ss), 0)
    ld = ImageDraw.Draw(layer)
    for (x1, y1, x2) in ((5.0, 7.0, 19.0), (5.0, 12.0, 19.0), (5.0, 17.0, 14.0)):
        _capsule(ld, (x1 * f, y1 * f), (x2 * f, y1 * f), 2.1 * f, 255)
    cx, cy, r = 19.0, 17.0, 1.35
    ld.ellipse([(cx - r) * f, (cy - r) * f, (cx + r) * f, (cy + r) * f], fill=255)
    alpha = layer.resize((size, size), Image.LANCZOS)
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    img.putalpha(alpha)  # RGB 全 0 = 黑色，模板图只看 alpha
    return img


def build_icns():
    iconset = os.path.join(TMP, "ProjectMonitor.iconset")
    os.makedirs(iconset, exist_ok=True)
    # 文件名是 iconutil 的硬约定，不能改
    mapping = [
        (16, "icon_16x16.png"),
        (32, "icon_16x16@2x.png"),
        (32, "icon_32x32.png"),
        (64, "icon_32x32@2x.png"),
        (128, "icon_128x128.png"),
        (256, "icon_128x128@2x.png"),
        (256, "icon_256x256.png"),
        (512, "icon_256x256@2x.png"),
        (512, "icon_512x512.png"),
        (1024, "icon_512x512@2x.png"),
    ]
    for size, name in mapping:
        draw_app_icon(size).save(os.path.join(iconset, name))

    icns = os.path.join(OUT, "icon.icns")
    iconutil = shutil.which("iconutil")
    if not iconutil:
        sys.exit("找不到 iconutil（只在 macOS 上生成 icns）。iconset 已保留在：" + iconset)
    subprocess.check_call([iconutil, "-c", "icns", iconset, "-o", icns])
    with open(icns, "rb") as fh:
        magic = fh.read(4)
    if magic != b"icns":
        sys.exit("生成的 icon.icns 文件头不是 icns：" + repr(magic))
    print("已生成  : desktop/build/icon.icns（%d 字节，16~1024 全尺寸）" % os.path.getsize(icns))


def main():
    os.makedirs(OUT, exist_ok=True)
    build_icns()
    draw_tray_template(16).save(os.path.join(OUT, "trayTemplate.png"))
    draw_tray_template(32).save(os.path.join(OUT, "trayTemplate@2x.png"))
    print("已生成  : desktop/build/trayTemplate.png（16x16）+ trayTemplate@2x.png（32x32）")
    shutil.rmtree(TMP, ignore_errors=True)


if __name__ == "__main__":
    main()
