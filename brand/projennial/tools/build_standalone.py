"""Build a completely self-contained, single-file version of the brand reader.

The editable sources stay split (source.html + styles.css + app.js + assets/).
This script inlines CSS, JS and every image into site/index.html so the page can
be opened from anywhere — no sibling files, no local server, no network.
"""
from __future__ import annotations

import base64
import mimetypes
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SITE = ROOT / "site"
ASSETS = SITE / "assets"


def data_uri(filename: str) -> str:
    path = ASSETS / filename
    mime = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
    if path.suffix == ".webp":
        mime = "image/webp"
    payload = base64.b64encode(path.read_bytes()).decode("ascii")
    return f"data:{mime};base64,{payload}"


def inline_asset_paths(text: str) -> str:
    def replace(match: re.Match[str]) -> str:
        return data_uri(match.group(1))
    return re.sub(r"assets/([A-Za-z0-9._-]+)", replace, text)


def main() -> None:
    source = (SITE / "source.html").read_text(encoding="utf-8")
    css = (SITE / "styles.css").read_text(encoding="utf-8")
    js = (SITE / "app.js").read_text(encoding="utf-8")

    css = inline_asset_paths(css)
    js = inline_asset_paths(js)

    # Replace the linked stylesheet with inline CSS.
    source = source.replace(
        '<link rel="stylesheet" href="styles.css">',
        "<style>\n" + css + "\n</style>",
    )
    # Replace the external script with the inline interaction layer.
    source = source.replace(
        '<script src="app.js"></script>',
        "<script>\n" + js + "\n</script>",
    )
    # Nav icon, hero icon and favicon become data URIs too.
    source = inline_asset_paths(source)

    leftover = re.findall(r"(?:src|href)=\"(?!data:|#|\.\./|[a-z]+:)[^\"]*\"", source)
    leftover += re.findall(r"url\([\"']?assets/", source)
    if leftover:
        raise SystemExit(f"unresolved local references: {leftover[:8]}")

    out = SITE / "index.html"
    out.write_text(source, encoding="utf-8")
    print(f"wrote standalone {out} ({out.stat().st_size:,} bytes)")


if __name__ == "__main__":
    main()
