"""Packs the game's sprites into two sheets, cuts the fonts down to what the page uses and converts the sounds.

Usage: SS14_ROOT=path/to/space-station-14 python gen/assets.py
"""
from __future__ import annotations

import json
import math
import subprocess
from pathlib import Path

from fontTools import subset
from PIL import Image

from extract import ROOT

TEXTURES = ROOT / "Resources/Textures"
AUDIO = ROOT / "Resources/Audio"
# MP3 plays in every browser. The game's OGG doesn't.
SOUNDS = {"build": "Items/deconstruct", "beep": "Machines/quickbeep", "click": "Items/pen_click", "glug": "Effects/Fluids/glug", "screwdriver": "Items/screwdriver2"}
FONTS = ROOT / "Resources/Fonts"
SRC = Path(__file__).parents[1] / "src"
PLUMBING = "_Starlight/Structures/Piping/Plumbing"
DUCT_STATES = ("ductStraight", "ductBend", "ductTJunction", "ductFourway", "ductConnector")

# RSI folder: (prefix in the sheet, states)
SPRITES: dict[str, tuple[str, tuple[str, ...]]] = {
    f"{PLUMBING}/fluid_ducts.rsi": ("duct0", DUCT_STATES),
    f"{PLUMBING}/fluid_ducts_alt1.rsi": ("duct1", DUCT_STATES),
    f"{PLUMBING}/fluid_ducts_alt2.rsi": ("duct2", DUCT_STATES),
    f"{PLUMBING}/plumbing_manifold.rsi": ("manifold", ("duct_manifold",)),
    f"{PLUMBING}/plumbers.rsi": ("machine", (
        "ductConnector", "ductConnector_connected", "tank", "buffer_tank", "pipe_input", "pipe_output",
        "reaction_chamber", "reaction_chamber_on", "pill_press", "pill_press_off", "filter", "filter_working",
        "filterF", "filterF_working", "filter_inline", "filter_inline_working", "synthesizer", "synthesizer_overlay",
        "disposal", "disposal_working")),
    "_Starlight/Structures/Machines/smart_dispenser.rsi": ("dispenser", ("dispenser", "dispenser-unshaded")),
    "Structures/Furniture/sink.rsi": ("sink", ("sink_wide",)),
    "Objects/Specific/Janitorial/drain.rsi": ("drain", ("icon", "fill-1")),
    "Objects/Specific/Janitorial/plunger.rsi": ("plunger", ("plunger",)),
    "Objects/Tools/screwdriver.rsi": ("screwdriver", ("screwdriver", "screwdriver-screwybits")),
    "Objects/Specific/Chemistry/pills.rsi": ("pills", tuple(f"pill{i}" for i in range(1, 21))),
    "Objects/Specific/Chemistry/beaker.rsi": ("beaker", ("beaker", *(f"beaker{i}" for i in range(1, 7)))),
    "Objects/Specific/Chemistry/beaker_large.rsi": (
        "beakerlarge", ("beakerlarge", *(f"beakerlarge{i}" for i in range(1, 7)))),
    "Objects/Specific/Chemistry/beaker_bluespace.rsi": ("bluespace", ("beakerbluespace",)),
    "Objects/Specific/Chemistry/jug.rsi": ("jug", ("icon_empty", *(f"fill-{i}" for i in range(1, 7)))),
    "_Starlight/Objects/Tools/rpld.rsi": ("rpld", ("icon",)),
    "Effects/rcd.rsi": ("rcd", ("construct0", "deconstruct2", "deconstructPreview")),
    "Structures/Piping/Atmospherics/condenser.rsi": (
        "condenser", ("off", "on", "pipe", "trans", *(f"fill-{i}" for i in range(1, 8)))),
    "Fluids/puddle.rsi": ("puddle", tuple(f"splat{i}" for i in range(16))),
}
TILES = ("plating", "lattice")
ICON_FOLDERS = ("_Starlight/Interface/Radial/RPLD",)
ICON_FILES = ("_Starlight/Interface/Radial/RCD/deconstruct.png",)
MENU_BUTTONS = ("back_normal", "back_hover", "close_normal", "close_hover")
CHARACTERS = "".join(map(chr, range(0x20, 0x7F))) + "\u00a0°±×–—’“”…•→←↑↓✓"


class Sheet:
    """A sheet of equal cells. Every sprite takes consecutive cells: all frames of south, north, east, west."""

    def __init__(self, cell: int) -> None:
        self.cell = cell
        self.cells: list[Image.Image] = []
        self.index: dict[str, list] = {}

    def add(self, name: str, image: Image.Image, dirs: int = 1, delays: list[float] | None = None) -> None:
        frames = len(delays) if delays else 1
        columns = image.width // self.cell
        self.index[name] = [len(self.cells), dirs, frames, delays[0] if delays else 0]
        for i in range(dirs * frames):
            x, y = i % columns * self.cell, i // columns * self.cell
            self.cells.append(image.crop((x, y, x + self.cell, y + self.cell)))

    def save(self, path: Path) -> dict:
        columns = math.ceil(math.sqrt(len(self.cells)))
        rows = math.ceil(len(self.cells) / columns)
        out = Image.new("RGBA", (columns * self.cell, rows * self.cell))
        for i, cell in enumerate(self.cells):
            out.paste(cell, (i % columns * self.cell, i // columns * self.cell))
        out.save(path, lossless=True, quality=100, method=6)
        print(f"{path.name}: {len(self.cells)} cells, {out.width}x{out.height}, {path.stat().st_size // 1024} KB")
        return {"cell": self.cell, "columns": columns, "sprites": self.index}


def read(path: Path) -> Image.Image:
    return Image.open(path).convert("RGBA")


def sprites() -> Sheet:
    sheet = Sheet(32)
    for folder, (prefix, states) in SPRITES.items():
        rsi = TEXTURES / folder
        meta = json.loads((rsi / "meta.json").read_text(encoding="utf-8-sig"))
        known = {s["name"]: s for s in meta["states"]}
        for state in states:
            info = known[state]
            delays = info.get("delays")
            if delays and any(d != delays[0] or len(set(d)) != 1 for d in delays):
                raise ValueError(f"{folder}/{state}: frames with different delays")
            sheet.add(f"{prefix}/{state}", read(rsi / f"{state}.png"), info.get("directions", 1),
                      delays[0] if delays else None)
    for tile in TILES:
        sheet.add(f"tile/{tile}", read(TEXTURES / f"Tiles/{tile}.png"))
    for button in MENU_BUTTONS:
        sheet.add(f"menu/{button}", read(TEXTURES / f"Interface/Radial/{button}.png"))
    return sheet


def icons() -> Sheet:
    sheet = Sheet(64)
    files = [p for folder in ICON_FOLDERS for p in sorted((TEXTURES / folder).glob("*.png"))]
    condenser = TEXTURES / "Structures/Piping/Atmospherics/condenser.rsi"
    for name, path in [(p.stem, p) for p in files + [TEXTURES / f for f in ICON_FILES]] + [("condenser", condenser / "off.png")]:
        image = read(path)
        sheet.add(name, image if image.size == (64, 64) else image.resize((64, 64), Image.Resampling.NEAREST))
    return sheet


def fonts(out: Path) -> None:
    for source, name in (("NotoSans/NotoSans-Regular.ttf", "noto-regular"), ("NotoSans/NotoSans-Bold.ttf", "noto-bold")):
        options = subset.Options(flavor="woff2", layout_features=["kern", "liga"])
        font = subset.load_font(FONTS / source, options)
        cutter = subset.Subsetter(options)
        cutter.populate(text=CHARACTERS)
        cutter.subset(font)
        subset.save_font(font, out / f"{name}.woff2", options)
        print(f"{name}.woff2: {(out / f'{name}.woff2').stat().st_size // 1024} KB")


def sounds(out: Path) -> None:
    out.mkdir(exist_ok=True)
    for name, source in SOUNDS.items():
        subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", AUDIO / f"{source}.ogg", "-map_metadata", "-1", "-ac", "1", "-b:a", "64k",
                        out / f"{name}.mp3"], check=True)
        print(f"{name}.mp3: {(out / f'{name}.mp3').stat().st_size // 1024} KB")


def main() -> None:
    out = SRC / "assets"
    out.mkdir(exist_ok=True)
    index = {"sprites": sprites().save(out / "sprites.webp"), "icons": icons().save(out / "icons.webp")}
    (SRC / "data/sheets.json").write_text(json.dumps(index, separators=(",", ":")), encoding="utf-8")
    for name, source in (("slot", "SlotBackground"), ("slot_active", "slot_highlight"), ("slot_hand", "Slots/hand_r_no_letter")):
        read(TEXTURES / f"Interface/Default/{source}.png").save(out / f"{name}.png", optimize=True)
    for name in ("lineedit", "cross.svg", "checkbox_checked.svg.96dpi", "checkbox_unchecked.svg.96dpi",
                 "inverted_triangle.svg"):
        read(TEXTURES / f"Interface/Nano/{name}.png").save(out / f"{name.split('.')[0]}.png", optimize=True)
    read(TEXTURES / "_Starlight/Objects/Tools/rpld.rsi/icon.png").resize((64, 64), Image.Resampling.NEAREST).save(
        out / "favicon.png", optimize=True)
    fonts(out)
    sounds(out / "sounds")


if __name__ == "__main__":
    main()
