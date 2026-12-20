#!/usr/bin/env python3
"""
make-mac-icons.py —— 生成 macOS 打包所需的 Projennial · 年轮图标资源。

设计源 = web/icon.svg / tools/make-brand-icons.py 的年轮 p 几何：
深松绿圆角底 + 象牙白外环与树干（构成小写 p）+ 苔绿中环 + 赭金内环 + 象牙白种子。
与 web/PWA 图标、Windows .ico 共用同一套品牌几何（不再使用旧紫色三横线）。

按矢量在目标分辨率重绘（不从位图放大），每个尺寸独立超采样后缩回。

产出（均入库，electron-builder 打包时直接使用）：
  desktop/build/icon.icns               应用图标（16/32/64/128/256/512/1024 全尺寸）
  desktop/build/trayTemplate.png        菜单栏模板图标 16x16（黑色 + alpha；16px 用外环 + 种子简化版）
  desktop/build/trayTemplate@2x.png     菜单栏模板图标 32x32（三环完整年轮 p）

用法：python3 tools/make-mac-icons.py
依赖：Pillow；iconutil 为 macOS 自带（生成 icns 那一步需要 iconutil）。
"""

import importlib.util
import os
import shutil
import subprocess
import sys
import tempfile

try:
    from PIL import Image, ImageDraw
except ImportError as e:  # pragma: no cover
    sys.exit("缺少依赖（Pillow）：%s" % e)

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "desktop", "build")
TMP = tempfile.mkdtemp(prefix="pm-mac-icons-")


def _load_brand_icons():
    """复用 make-brand-icons.py 的矢量几何 / 配色，避免两份图标定义漂移。"""
    path = os.path.join(ROOT, "tools", "make-brand-icons.py")
    spec = importlib.util.spec_from_file_location("projennial_make_brand_icons", path)
    if spec is None or spec.loader is None:
        sys.exit("找不到品牌图标脚本：" + path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


brand = _load_brand_icons()

# iconutil 的 iconset 文件名是硬约定：同一个尺寸会出现在 1x 与 @2x 两个槽位。
ICON_SLOTS = [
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


def draw_app_icon(size):
    """按年轮 p 矢量几何重绘 app 图标：圆角透明底，与 web/icon-512.png 同源。"""
    supersample = 4 if size <= 512 else 2
    return brand.render(size, transparent_bg=True, supersample=supersample)


def _template_plan(size):
    """菜单栏模板图的小尺寸取舍：16px 只留外环 + 种子（三环会糊成噪点），32px 用完整三环。"""
    if size <= 16:
        return [(brand.R_OUTER, 36.0)], 26.0
    return [
        (brand.R_OUTER, brand.W_OUTER),
        (brand.R_MOSS, brand.W_MOSS),
        (brand.R_OCHRE, brand.W_OCHRE),
    ], brand.R_SEED


def draw_tray_template(size):
    """
    macOS 菜单栏模板图标：只用 alpha 通道（系统会按亮/暗色自动反色）。
    图形来自年轮 p：外环 / 中环 / 内环 / 种子 + 左侧圆头树干。
    """
    rings, seed = _template_plan(size)
    half = max(w for _, w in rings) / 2.0
    left = min(brand.CX - brand.R_OUTER - half, brand.STEM_X - brand.W_STEM / 2.0)
    right = brand.CX + brand.R_OUTER + half
    top = min(brand.CY - brand.R_OUTER - half, brand.STEM_Y1 - brand.W_STEM / 2.0)
    bottom = max(brand.CY + brand.R_OUTER + half, brand.STEM_Y2 + brand.W_STEM / 2.0)

    ss = size * 8
    margin = max(1.0, round(size * 0.06))
    # 设计坐标 → 超采样画布：先把最终像素里的可用边长按超采样倍率放大。
    k = min((size - 2 * margin) / (right - left), (size - 2 * margin) / (bottom - top)) * (ss / size)
    ox = (ss - (right - left) * k) / 2.0 - left * k
    oy = (ss - (bottom - top) * k) / 2.0 - top * k

    layer = Image.new("L", (ss, ss), 0)
    ld = ImageDraw.Draw(layer)

    def X(v):
        return ox + v * k

    def Y(v):
        return oy + v * k

    for r, w in rings:
        ld.ellipse([X(brand.CX - r - w / 2), Y(brand.CY - r - w / 2),
                    X(brand.CX + r + w / 2), Y(brand.CY + r + w / 2)],
                   outline=255, width=max(1, round(w * k)))

    ld.ellipse([X(brand.CX - seed), Y(brand.CY - seed),
                X(brand.CX + seed), Y(brand.CY + seed)], fill=255)

    x0 = X(brand.STEM_X)
    y1, y2 = Y(brand.STEM_Y1), Y(brand.STEM_Y2)
    ww = max(1, round(brand.W_STEM * k))
    rr = ww / 2.0
    ld.line([(x0, y1), (x0, y2)], fill=255, width=ww)
    for yy in (y1, y2):
        ld.ellipse([x0 - rr, yy - rr, x0 + rr, yy + rr], fill=255)

    alpha = layer.resize((size, size), Image.LANCZOS)
    # LANCZOS 的振铃会在画布边缘留下 1~14 的极淡 alpha，清掉以保留干净的 1px 安全边。
    alpha = alpha.point(lambda v: 0 if v < 16 else v)
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    img.putalpha(alpha)  # RGB 全 0 = 黑色，模板图只看 alpha
    return img


def build_icns():
    iconset = os.path.join(TMP, "Projennial.iconset")
    os.makedirs(iconset, exist_ok=True)
    cache = {}
    for size, name in ICON_SLOTS:
        if size not in cache:
            cache[size] = draw_app_icon(size)
        cache[size].save(os.path.join(iconset, name))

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
