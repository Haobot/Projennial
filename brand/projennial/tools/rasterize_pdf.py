"""Rasterize a PDF's pages into preview PNGs for visual QA."""
import sys
from pathlib import Path

import fitz

pdf_path = Path(sys.argv[1])
out_dir = Path(sys.argv[2])
out_dir.mkdir(parents=True, exist_ok=True)

doc = fitz.open(pdf_path)
print(f"pages={len(doc)}")
for i, page in enumerate(doc, 1):
    pix = page.get_pixmap(matrix=fitz.Matrix(4 / 3, 4 / 3), alpha=False)
    out = out_dir / f"proposal-{i:02d}.png"
    pix.save(out)
    print(f"{out.name}: {pix.width}x{pix.height}, text_chars={len(page.get_text())}")
