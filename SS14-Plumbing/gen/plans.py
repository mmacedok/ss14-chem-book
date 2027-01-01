"""Works out how to make each chemical, and groups of medicines, with plumbing (gen/plans.ts) and draws the builds, for
SS14 Chem Solver.

Usage: python gen/plans.py recipes.json folder
"""
from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageEnhance, ImageFont

ROOT = Path(__file__).parents[1]
SHEET = json.loads((ROOT / "src/data/sheets.json").read_text(encoding="utf-8"))["sprites"]
SPRITES = Image.open(ROOT / "src/assets/sprites.webp").convert("RGBA")
TILE = 32
SCALE = 3
ROWS = {2: 0, 1: 1, 8: 2, 4: 3}  # Sprites keep their directions as south, north, east, west.
BADGE = 11  # Radius of the number on each machine.
STEP = {1: (0, -1), 2: (0, 1), 4: (-1, 0), 8: (1, 0)}  # North, south, west, east, with y down.
FLOOR, LINE = 0.4, "#0c0c0f"  # The floor is dimmed and lined, so that the pipes stand out.
JOINT, INTO, OUT_OF = "#ffffff", "#ff5a4d", "#4dc3ff"


def sprite(name: str, direction: int = 2) -> Image.Image:
    start, dirs, frames, _ = SHEET["sprites"][name]
    cell = start + (ROWS[direction] * frames if dirs > 1 else 0)
    x, y = cell % SHEET["columns"] * TILE, cell // SHEET["columns"] * TILE
    return SPRITES.crop((x, y, x + TILE, y + TILE))


def _joints(picture: dict) -> list[tuple[float, float, int, str]]:
    """Where two pieces are joined: the middle of the edge, the way things go over it (0 for both) and the color."""
    joints = {}
    for end in sorted(picture["ends"], key=lambda end: ("both", "out", "in").index(end["way"])):
        if end["joined"]:
            dx, dy = STEP[end["dir"]]
            back = {1: 2, 2: 1, 4: 8, 8: 4}[end["dir"]]
            joints[end["x"] + 0.5 + dx / 2, end["y"] + 0.5 + dy / 2] = {
                "both": (0, JOINT), "out": (end["dir"], OUT_OF), "in": (back, INTO)}[end["way"]]
    return [(x, y, *joint) for (x, y), joint in joints.items()]


def _mark(pen: ImageDraw.ImageDraw, x: float, y: float, way: int, color: str) -> None:
    """A plug over the edge of two tiles that are joined, or an arrow if things only go one way."""
    x, y = x * TILE * SCALE, y * TILE * SCALE
    if not way:
        pen.rounded_rectangle((x - 9, y - 9, x + 9, y + 9), 4, color, LINE, 3)
        return
    dx, dy = STEP[way]
    points = [(16, 0), (-10, 15), (-10, -15)]
    pen.polygon([(x + dx * a - dy * b, y + dy * a + dx * b) for a, b in points], color, LINE, 3)


def draw(picture: dict, path: Path) -> None:
    width, height = (n * TILE for n in picture["size"])
    image = Image.new("RGBA", (width, height))
    for x in range(0, width, TILE):
        for y in range(0, height, TILE):
            image.paste(ImageEnhance.Brightness(sprite("tile/plating")).enhance(FLOOR), (x, y))
    for part in picture["sprites"]:
        layer = sprite(part["sprite"], part["dir"])
        if part.get("color"):
            tinted = ImageChops.multiply(layer, Image.new("RGBA", layer.size, part["color"]))
            tinted.putalpha(layer.getchannel("A"))
            layer = tinted
        if part["sprite"] == "machine/ductConnector":  # An end that isn't joined to anything.
            layer = ImageEnhance.Brightness(layer).enhance(FLOOR)
        whole = Image.new("RGBA", image.size)
        whole.paste(layer, (part["x"], part["y"]))
        image.alpha_composite(whole)
    image = image.resize((width * SCALE, height * SCALE), Image.Resampling.NEAREST)
    pen, font = ImageDraw.Draw(image), ImageFont.load_default(size=16)
    for joint in _joints(picture):
        _mark(pen, *joint)
    for number, (x, y) in enumerate(picture["machines"], 1):
        at = ((x * TILE + 5) * SCALE, (y * TILE + 5) * SCALE)
        pen.ellipse([at[0] - BADGE, at[1] - BADGE, at[0] + BADGE, at[1] + BADGE], fill="#e3bb6b", outline="#16161a", width=2)
        pen.text(at, str(number), fill="#16161a", font=font, anchor="mm")
    image.convert("RGB").quantize(128).save(path, optimize=True)


def main(recipes: str, folder: Path) -> None:
    folder.mkdir(exist_ok=True)
    plans = folder / "plans.json"
    subprocess.run(["node", ROOT / "gen/plans.ts", recipes, plans], check=True)
    made = json.loads(plans.read_text(encoding="utf-8"))
    for old in folder.glob("*.png"):
        old.unlink()
    for shape, picture in made["pictures"].items():
        draw(picture, folder / f"{shape}.png")
    shapes = {shape: {"size": p["size"], "machines": p["machines"], "pieces": p["pieces"]} for shape, p in made.pop("pictures").items()}
    plans.write_text(json.dumps(made | {"shapes": shapes}, separators=(",", ":")) + "\n", encoding="utf-8", newline="")


if __name__ == "__main__":
    main(sys.argv[1], Path(sys.argv[2]))
