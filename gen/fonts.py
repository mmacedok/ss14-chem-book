"""Cuts the fonts down to what a browser needs first: the letters and signs the site uses, packed as WOFF2.

    pip install fonttools brotli
    python gen/fonts.py

The whole fonts stay in gen/fonts. What the first files leave out goes in a second one for each, which a browser only
fetches when a page has one of its letters, for example in the name of a community build.
"""
from __future__ import annotations

import re
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont

SOURCE = Path(__file__).with_name("fonts")
DOCS = Path(__file__).resolve().parent.parent / "docs"
OUT = DOCS / "fonts"
FONTS = (("boxfont", "Boxfont", "normal"), ("NotoSans-Regular", "Noto Game", "normal"), ("NotoSans-Bold", "Noto Game", "bold"))
# Latin letters with their accents, and the usual signs: what people type, whatever the pages hold today.
ALWAYS = {*range(0x20, 0x7F), *range(0xA0, 0x180), *range(0x2010, 0x2028), *range(0x2030, 0x203B), *range(0x2070, 0x2095),
          0x20AC, 0x2122, *range(0x2190, 0x2196), 0x2212, 0x2248, 0x2260, 0x2264, 0x2265, 0xFFFD}


def used() -> set[int]:
    """Every character in the site's own pages, script and data."""
    files = [*DOCS.glob("*.html"), *DOCS.glob("*.js"), *(DOCS / "data").rglob("*.json")]
    return {ord(c) for file in files for c in set(file.read_text(encoding="utf-8"))}


def write(name: str, letters: set[int], out: Path) -> int:
    options = subset.Options(flavor="woff2", layout_features=["*"], notdef_outline=True)
    font = subset.load_font(SOURCE / f"{name}.ttf", options)
    cutter = subset.Subsetter(options)
    cutter.populate(unicodes=letters)
    cutter.subset(font)
    subset.save_font(font, out, options)
    return out.stat().st_size


def ranges(letters: set[int], avoid: set[int]) -> str:
    """As CSS writes them, U+370-3FF, run together unless that takes in one to avoid: asking for it would fetch the file."""
    found: list[list[int]] = []
    for letter in sorted(letters):
        if found and letter - found[-1][1] < 64 and not any(between in avoid for between in range(found[-1][1] + 1, letter)):
            found[-1][1] = letter
        else:
            found.append([letter, letter])
    return ", ".join(f"U+{a:X}" if a == b else f"U+{a:X}-{b:X}" for a, b in found)


def main() -> None:
    wanted, faces = ALWAYS | used(), []
    for name, family, weight in FONTS:
        has = set(TTFont(SOURCE / f"{name}.ttf").getBestCmap())
        first, rest = has & wanted, {c for c in has - wanted if c >= 0x20}
        sizes = [write(name, first, OUT / f"{name}.woff2")]
        face = f'@font-face {{ font-family: "{family}"; font-weight: {weight}; font-display: swap; src: url("fonts/%s.woff2") format("woff2");'
        if rest:
            sizes.append(write(name, rest, OUT / f"{name}-more.woff2"))
            faces.append(f"{face % (name + '-more')}\n    unicode-range: {ranges(rest, wanted)}; }}")
        faces.append(face % name + " }")  # Last, so that the browser looks here first.
        print(name, len(first), "letters,", len(rest), "more:", " + ".join(f"{size / 1000:.1f} KB" for size in sizes))
    style = DOCS / "style.css"
    text = style.read_text(encoding="utf-8")
    block = "\n".join(faces)
    text = text.replace("%FONTS%", block) if "%FONTS%" in text else re.sub(
        r"(?:@font-face \{[^}]*\}\n)+", lambda _: block + "\n", text, count=1)
    style.write_text(text, encoding="utf-8", newline="\n")


if __name__ == "__main__":
    main()
