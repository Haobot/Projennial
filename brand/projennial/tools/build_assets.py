"""Build the exploratory Projennial identity marks as self-contained SVG files.

The wordmarks are converted to vector outlines so the deliverables do not depend
on fonts being installed. All artwork here is original concept work.
"""
from __future__ import annotations

from pathlib import Path
from xml.sax.saxutils import escape

from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

ROOT = Path(__file__).resolve().parents[1]
FONT_DIR = Path("C:/Windows/Fonts")


class OutlineFont:
    def __init__(self, filename: str, *, wght: float | None = None, wdth: float | None = None):
        font = TTFont(str(FONT_DIR / filename))
        if "fvar" in font and (wght is not None or wdth is not None):
            location = {}
            for axis in font["fvar"].axes:
                if axis.axisTag == "wght" and wght is not None:
                    location["wght"] = wght
                if axis.axisTag == "wdth" and wdth is not None:
                    location["wdth"] = wdth
            font = instantiateVariableFont(font, location, inplace=False)
        self.font = font
        self.glyphs = font.getGlyphSet()
        self.cmap = font.getBestCmap()
        self.upm = font["head"].unitsPerEm

    def width(self, text: str, size: float, tracking: float = 0.0) -> float:
        scale = size / self.upm
        return sum(self.glyphs[self.cmap[ord(ch)]].width * scale for ch in text) + tracking * max(0, len(text) - 1)

    def path(self, text: str, size: float, x: float, baseline: float, *, fill: str,
             tracking: float = 0.0, opacity: float | None = None, skip: set[str] | None = None,
             anchor: str = "start") -> tuple[str, list[tuple[str, float, float]]]:
        """Return an SVG path for text and the (glyph, x, advance) placement list."""
        scale = size / self.upm
        if anchor in {"middle", "end"}:
            w = self.width(text, size, tracking)
            x -= w / (2 if anchor == "middle" else 1)
        cursor = x
        chunks: list[str] = []
        positions: list[tuple[str, float, float]] = []
        for ch in text:
            glyph = self.glyphs[self.cmap[ord(ch)]]
            advance = glyph.width * scale
            positions.append((ch, cursor, advance))
            if skip and ch in skip:
                cursor += advance + tracking
                continue
            pen = SVGPathPen(self.glyphs, ntos=lambda value: f"{value:.2f}")
            glyph.draw(TransformPen(pen, (scale, 0, 0, -scale, cursor, baseline)))
            commands = pen.getCommands()
            if commands:
                chunks.append(commands)
            cursor += advance + tracking
        extra = f' opacity="{opacity}"' if opacity is not None else ""
        return f'<path fill="{fill}"{extra} d="{" ".join(chunks)}"/>', positions


def label(text: str, font: OutlineFont, size: float, x: float, baseline: float, fill: str,
          tracking: float = 0.0, anchor: str = "start", opacity: float | None = None) -> str:
    path, _ = font.path(text, size, x, baseline, fill=fill, tracking=tracking, anchor=anchor, opacity=opacity)
    return path


def wrap_svg(width: int, height: int, body: str, title: str) -> str:
    return "\n".join([
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" viewBox="0 0 {width} {height}" role="img" aria-labelledby="title">',
        f'  <title id="title">{escape(title)}</title>',
        body,
        '</svg>',
        '',
    ])


SERIF = OutlineFont("georgia.ttf")
GILL = OutlineFont("GIL_____.TTF")
GILL_BOLD = OutlineFont("GILB____.TTF")
SANS = OutlineFont("seguisb.ttf")
BAHN = OutlineFont("bahnschrift.ttf", wght=650)
BAHN_LIGHT = OutlineFont("bahnschrift.ttf", wght=400)
MONO = OutlineFont("CascadiaMono.ttf", wght=500)


def mark_annual(size: int = 364) -> str:
    """A capital P built as a trunk + annual rings, with a seed at the centre."""
    return f'''<g id="annual-mark">
  <rect width="512" height="512" rx="116" fill="#123C32"/>
  <!-- hidden registration guide: no visible border -->
  <!-- outer ring + trunk: silhouette is a capital P -->
  <circle cx="250" cy="232" r="138" fill="none" stroke="#F4ECD8" stroke-width="34"/>
  <rect x="126" y="100" width="50" height="328" rx="25" fill="#F4ECD8"/>
  <!-- inner annual rings; slight offsets keep them organic rather than mechanical -->
  <circle cx="247" cy="235" r="91" fill="none" stroke="#A9C685" stroke-width="28"/>
  <circle cx="252" cy="231" r="49" fill="none" stroke="#E2AE58" stroke-width="26"/>
  <!-- the seed / commit -->
  <circle cx="252" cy="231" r="18" fill="#F4ECD8"/>
</g>'''


def build_annual_svg() -> str:
    body = f'''  <rect width="1500" height="600" fill="#F3EDDF"/>
  <svg x="106" y="116" width="368" height="368" viewBox="0 0 512 512">{mark_annual()}</svg>
  {label("Projennial", SERIF, 182, 532, 341, "#143D33", tracking=-4.5)}
  {label("PROJECT CARE, YEAR AFTER YEAR", SANS, 24, 540, 438, "#526B57", tracking=5.2)}
'''
    return wrap_svg(1500, 600, body, "Projennial — 01 The Annual Mark — 年轮 P")


def mark_rooted_j(variant: str = "clay") -> str:
    """A lowercase j: seed above, living roots below. Built for small icon use too."""
    if variant == "clay":
        bg, stem, dot, root = "#D96F52", "#F9F0DD", "#F2C35D", "#173F35"
    else:
        bg, stem, dot, root = "#173F35", "#F9F0DD", "#E47D5E", "#A9C685"
    return f'''<g id="rooted-j-mark">
  <rect width="512" height="512" rx="116" fill="{bg}"/>
  <!-- seed / dot -->
  <circle cx="250" cy="107" r="34" fill="{dot}"/>
  <!-- j stem -->
  <path d="M250 173 L250 307" fill="none" stroke="{stem}" stroke-width="52" stroke-linecap="round"/>
  <!-- taproot -->
  <path d="M250 296 C250 340 260 369 248 419" fill="none" stroke="{root}" stroke-width="19" stroke-linecap="round"/>
  <!-- left roots -->
  <path d="M250 309 C221 320 190 339 164 368 C154 379 143 389 129 395" fill="none" stroke="{root}" stroke-width="16" stroke-linecap="round"/>
  <path d="M198 335 C195 354 184 371 173 389" fill="none" stroke="{root}" stroke-width="12.5" stroke-linecap="round"/>
  <!-- right roots -->
  <path d="M250 306 C284 317 318 338 342 365 C354 379 368 385 383 386" fill="none" stroke="{root}" stroke-width="16" stroke-linecap="round"/>
  <path d="M303 326 C307 345 321 358 329 375" fill="none" stroke="{root}" stroke-width="12.5" stroke-linecap="round"/>
</g>'''


def rooted_j_art(jx: float, baseline: float, *, scale: float = 1.0, ink: str = "#1D2D26",
                 seed: str = "#DF7152", root: str = "#2F8F65") -> str:
    """Custom j integrated into the lowercase wordmark; measurements tuned at 190 px."""
    s = scale
    def y(delta: float) -> float:
        return baseline + delta * s
    def x(delta: float) -> float:
        return jx + delta * s
    def root_path(d: str, width: float) -> str:
        return (f'<path d="{d}" fill="none" stroke="{root}" stroke-width="{width * s:.2f}" '
                f'stroke-linecap="round" stroke-linejoin="round"/>')
    parts = [
        f'<circle cx="{x(0):.2f}" cy="{y(-113):.2f}" r="{11.8 * s:.2f}" fill="{seed}"/>',
        f'<path d="M {x(0):.2f} {y(-82):.2f} L {x(0):.2f} {y(49):.2f}" fill="none" stroke="{ink}" '
        f'stroke-width="{16.5 * s:.2f}" stroke-linecap="round"/>',
        # the rooted descender
        root_path(f"M {x(0):.2f} {y(42):.2f} C {x(0):.2f} {y(79):.2f}, {x(8):.2f} {y(101):.2f}, {x(1):.2f} {y(135):.2f}", 5.8),
        root_path(f"M {x(0):.2f} {y(49):.2f} C {x(-22):.2f} {y(61):.2f}, {x(-45):.2f} {y(82):.2f}, {x(-60):.2f} {y(106):.2f}", 5.1),
        root_path(f"M {x(0):.2f} {y(47):.2f} C {x(23):.2f} {y(58):.2f}, {x(46):.2f} {y(80):.2f}, {x(61):.2f} {y(108):.2f}", 5.1),
        root_path(f"M {x(-27):.2f} {y(72):.2f} C {x(-30):.2f} {y(87):.2f}, {x(-36):.2f} {y(100):.2f}, {x(-41):.2f} {y(115):.2f}", 4.2),
        root_path(f"M {x(31):.2f} {y(72):.2f} C {x(33):.2f} {y(88):.2f}, {x(41):.2f} {y(98):.2f}, {x(46):.2f} {y(113):.2f}", 4.2),
    ]
    return "\n  ".join(parts)


def build_rooted_svg() -> str:
    ink, green, seed, paper = "#1D2D26", "#2F8F65", "#DF7152", "#F5EEE1"
    word_size, word_x, word_baseline, tracking = 190.0, 533.0, 316.0, -1.6
    word_path, positions = GILL.path("projennial", word_size, word_x, word_baseline, fill=ink,
                                     tracking=tracking, skip={"j"})
    _, jx, jadv = next(item for item in positions if item[0] == "j")
    j_center = jx + jadv * 0.5 - 0.5
    scale = word_size / 190.0
    # Keep the custom j's dot aligned with the ascenders of the Gill wordmark.
    body = f'''  <rect width="1500" height="600" fill="{paper}"/>
  <svg x="102" y="121" width="366" height="366" viewBox="0 0 512 512">{mark_rooted_j('clay')}</svg>
  <g id="wordmark">
  {word_path}
  {rooted_j_art(j_center, word_baseline, scale=scale, ink=ink, seed=seed, root=green)}
  </g>
  {label("THE CARE AFTER THE CODE", SANS, 24, 543, 506, "#53685A", tracking=5.2)}
'''
    return wrap_svg(1500, 600, body, "Projennial — 02 The Rooted Letter — 根系 j")


def mark_branch_p() -> str:
    """A P drawn as a git-like network of branch lines, ending in a new leaf."""
    return '''<g id="branch-p-mark">
  <rect width="512" height="512" rx="116" fill="#0F2420"/>
  <!-- trunk -->
  <path d="M154 430 L154 110" fill="none" stroke="#F5F0E3" stroke-width="46" stroke-linecap="round"/>
  <!-- bowl: one growing branch loops back to the trunk -->
  <path d="M154 110 H286 C338 110 372 143 372 186 C372 231 335 270 283 270 H154" fill="none" stroke="#C7F36B" stroke-width="44" stroke-linecap="round" stroke-linejoin="round"/>
  <!-- new growth: a side branch leaves the bowl and becomes a leaf -->
  <path d="M296 112 C329 107 357 95 381 78" fill="none" stroke="#49D8B3" stroke-width="25" stroke-linecap="round"/>
  <path d="M378 82 C391 45 427 28 460 35 C450 68 423 94 378 82 Z" fill="#49D8B3"/>
  <path d="M391 76 C410 64 431 51 447 43" fill="none" stroke="#0F2420" stroke-width="5" stroke-linecap="round" opacity="0.76"/>
  <!-- contribution / commit nodes -->
  <circle cx="154" cy="110" r="24" fill="#F5F0E3"/>
  <circle cx="154" cy="110" r="10" fill="#0F2420"/>
  <circle cx="370" cy="190" r="23" fill="#FF8B66"/>
  <circle cx="370" cy="190" r="8" fill="#0F2420"/>
  <circle cx="154" cy="270" r="23" fill="#49D8B3"/>
  <circle cx="154" cy="270" r="8" fill="#0F2420"/>
  <circle cx="154" cy="388" r="11" fill="#C7F36B"/>
</g>'''


def build_branch_svg() -> str:
    cream, lime, teal, pink, forest = "#F5F0E3", "#C7F36B", "#49D8B3", "#FF8B66", "#0F2420"
    word_size, word_x, baseline, tracking = 183.0, 526.0, 347.0, -2.6
    proj_path, _ = BAHN.path("Proj", word_size, word_x, baseline, fill=lime, tracking=tracking)
    proj_w = BAHN.width("Proj", word_size, tracking)
    ennial_path, _ = BAHN.path("ennial", word_size, word_x + proj_w + tracking, baseline, fill=cream, tracking=tracking)
    body = f'''  <rect width="1500" height="600" fill="{forest}"/>
  <svg x="104" y="116" width="368" height="368" viewBox="0 0 512 512">{mark_branch_p()}</svg>
  <g id="wordmark">
  {proj_path}
  {ennial_path}
  </g>
  {label("GROWN BY MANY. KEPT FOR YEARS.", SANS, 23, 534, 442, "#A6CDBB", tracking=4.5)}
'''
    return wrap_svg(1500, 600, body, "Projennial — 03 The Branching P — 枝脉 P")


def main() -> None:
    (ROOT / "concepts").mkdir(exist_ok=True)
    (ROOT / "concepts" / "01-the-annual-mark.svg").write_text(build_annual_svg(), encoding="utf-8")
    (ROOT / "concepts" / "02-the-rooted-letter.svg").write_text(build_rooted_svg(), encoding="utf-8")
    (ROOT / "concepts" / "03-the-branching-p.svg").write_text(build_branch_svg(), encoding="utf-8")
    for name in ("01-the-annual-mark.svg", "02-the-rooted-letter.svg", "03-the-branching-p.svg"):
        print(f"wrote concepts/{name}")


if __name__ == "__main__":
    main()
