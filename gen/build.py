"""Writes the website's data and pictures (docs/data, docs/img) from a Starlight checkout.

    SS14_RESOURCES=<checkout>/Resources python gen/build.py
"""
from __future__ import annotations

import html
import json
import math
import os
import re
import shutil
import subprocess
from collections import Counter
from fractions import Fraction
from pathlib import Path

from PIL import Image, ImageChops

import book
import items
from chem import RESOURCES, load_containers, load_game_bundle, presses
from facts import OTHER_SECTION, SECTIONS, Facts

DOCS = Path(__file__).resolve().parent.parent / "docs"
DATA, IMG = DOCS / "data", DOCS / "img"
TEXTURES = RESOURCES / "Textures"
SIZES = list(range(5, 1201, 5))
LABEL_LIMIT = 50  # The hand labeler refuses a longer paste.
COOKBOOK = "From the Antagonist's Cookbook"
VIEWS = (("auto", "Dispenser only", "Objects/Specific/Chemistry/beaker.rsi/beaker.png"),
         ("book", "Step by step", "Objects/Misc/books.rsi/book_icon.png"),
         ("kit", "Mixes", "Objects/Weapons/Grenades/grenade.rsi/icon.png"),
         ("made", "Items", "Objects/Materials/Sheets/other.rsi/plastic.png"),
         ("extras", "Curiosities", "Objects/Power/light_bulb.rsi/normal.png"))

_JOB = "Interface/Misc/job_icons.rsi/"
_SIGN = "Structures/Wallmounts/signs.rsi/"
# Department colours and sprites for the section banners: colour, badge, decorations, stripe.
STYLES = {
    "Favourites": ("#fcdf03", _JOB + "Captain.png", ["Clothing/Neck/Medals/gold.rsi/icon.png"]),
    SECTIONS["Medicine"]: ("#57b8f0", _JOB + "MedicalDoctor.png",
                           ["Objects/Specific/Medical/firstaidkits.rsi/firstaid.png", _SIGN + "medbay.png"]),
    SECTIONS["Narcotics"]: ("#fa7500", _JOB + "Chemist.png",
                            ["Objects/Specific/Chemistry/pills_canister.rsi/pill_canister.png", _SIGN + "chem.png"]),
    SECTIONS["Toxins"]: ("#ff4242", _SIGN + "danger.png", [_SIGN + "corrosives.png", _SIGN + "toxins.png"]),
    SECTIONS["Botanical"]: ("#539c00", _JOB + "Botanist.png",
                            ["Objects/Specific/Hydroponics/ambrosia_vulgaris.rsi/produce.png", _SIGN + "hydro.png"]),
    OTHER_SECTION: ("#cd7ccd", _JOB + "Scientist.png",
                    ["Objects/Specific/Chemistry/chem_bag.rsi/icon.png", _SIGN + "sci.png"]),
    COOKBOOK: ("#b52424", _JOB + "Syndicate.png", ["Objects/Specific/Medical/syndihypo.rsi/hypo.png",
                                                    "Objects/Weapons/Grenades/syndgrenade.rsi/icon.png"]),
    "Dispenser only": ("#fa7500", _JOB + "Chemist.png",
                       ["Objects/Specific/Chemistry/beaker.rsi/beaker.png", _SIGN + "chem.png"]),
    "Step by step": ("#cd7ccd", _JOB + "Scientist.png", ["Objects/Misc/books.rsi/book_icon.png", _SIGN + "rnd.png"]),
    "Mixes": ("#b52424", _JOB + "Syndicate.png", ["Objects/Weapons/Grenades/grenade.rsi/icon.png",
                                                  "Objects/Weapons/Grenades/syndgrenade.rsi/icon.png"]),
}
_SAME_STYLE = {
    "Step by step": ("Materials", "Items", "Needs fuel, uranium or plasma", "Materials, soap and contraband",
                     "Machines and production", "Artifacts", "Slime extracts"),
    SECTIONS["Toxins"]: ("Blasts, smoke and gas", "Heat and gas", "Spill effects"),
    SECTIONS["Botanical"]: ("Food", "Plants", "Floors, breathing and plants"),
    SECTIONS["Medicine"]: ("Soap", "Medical and surgery", "Transformations and revival", "Plain healing and damage"),
    SECTIONS["Narcotics"]: ("Speed, sleep and combat", "Dwarf drinks", "Jokes, voices and hallucinations"),
    OTHER_SECTION: ("Toys and swords", "Cooking", "Gimmicks", "Fire, machines and creatures", "Species quirks",
                    "Not certain"),
    "Dispenser only": ("Made at the dispenser", "Food from mixing"),
    COOKBOOK: ("Weapons, toys and spawns", "Weapons and sabotage"),
}
for _from, _titles in _SAME_STYLE.items():
    STYLES.update(dict.fromkeys(_titles, STYLES[_from]))

credits: dict[str, tuple[str, str]] = {}  # rsi folder: (licence, copyright)


def number(amount) -> str:
    return f"{round(float(amount), 2):g}"


def plural(count: int, word: str, many: str = "") -> str:
    return f"{count} {word if count == 1 else many or word + 's'}"


def readable(colour) -> str:
    """The chemical's colour, lightened until it can be read on the dark cards."""
    r, g, b = colour
    while 0.299 * r + 0.587 * g + 0.114 * b < 155:
        r, g, b = (c + (255 - c) * 0.2 for c in (r, g, b))
    return f"#{round(r):02x}{round(g):02x}{round(b):02x}"


def credit(path: Path) -> None:
    meta = path.parent / "meta.json"
    found = json.loads(meta.read_text(encoding="utf-8-sig")) if meta.exists() else {}
    credits[path.parent.relative_to(TEXTURES).as_posix()] = (
        found.get("license", "see the game's repository"), found.get("copyright", ""))


def sprite(path: Path) -> str:
    """Copies the first frame of a game sprite, cut to what is drawn. Returns its address on the site."""
    credit(path)
    name = path.relative_to(TEXTURES).as_posix().replace(".rsi/", "-").replace("/", "-").lower()
    image = Image.open(path).convert("RGBA").crop((0, 0, 32, 32))
    image.crop(image.getbbox()).save(IMG / name)
    return "img/" + name


class Beakers:
    """The game's beaker filled with liquid of each colour that is needed."""

    def __init__(self) -> None:
        folder = TEXTURES / "Objects/Specific/Chemistry/beaker.rsi"
        credit(folder / "beaker.png")
        self.glass = Image.open(folder / "beaker.png").convert("RGBA")
        self.shape = Image.open(folder / "beaker6.png").convert("RGBA")
        self.made: set[str] = set()

    def __call__(self, colour) -> str:
        name = "beaker-%02x%02x%02x.png" % tuple(colour)
        if name not in self.made:
            liquid = ImageChops.multiply(self.shape, Image.new("RGBA", self.shape.size, (*colour, 255)))
            liquid.putalpha(self.shape.getchannel("A"))
            image = Image.alpha_composite(self.glass, liquid)
            image.crop(self.glass.getbbox()).save(IMG / name)
            self.made.add(name)
        return "img/" + name


class Book:
    def __init__(self) -> None:
        self.solver, facts_data = load_game_bundle()
        self.facts = Facts(_data=facts_data)
        self.automatic = self.solver.craftable()
        self.auto_set = set(self.automatic)
        self.stepped = book.entries(self.solver, self.automatic)
        self.kits = {kit["name"]: kit for kit in book.KITS}
        self.need = {r["id"]: r["need"] for r in self.solver.reactions}
        self.wanted: set[str] = set()  # Reagents that some page lists.
        self.solved: dict[tuple[str, int], dict | None] = {}

    def name(self, reagent: str) -> str:
        name = self.solver.names.get(reagent, reagent)
        return name[:1].upper() + name[1:]

    def colour(self, reagent: str):
        return self.solver.colors.get(reagent, (200, 200, 200))

    # ------------------------------------------------------------ pieces of a page

    def row(self, reagent: str, amount, order: bool = False) -> list:
        """[reagent, amount] and, for the dispenser, the buttons that add up to it."""
        self.wanted.add(reagent)
        made = [reagent, f"{number(amount)}u"]
        if order:
            made.append(" + ".join(str(b) for _, b in presses([(reagent, int(amount))])))
        return made

    def source(self, reagent: str) -> list:
        words = book.SOURCES.get(reagent, "not made by chemistry: grind or find it")
        return [words[:1].upper() + words[1:]]

    def problem(self, adds) -> str:
        """What the machine would run out of."""
        totals: Counter[str] = Counter()
        for reagent, amount in adds:
            totals[reagent] += amount
        found = [f"{total}u of {self.name(r)} (a jug holds {self.facts.jugs[r]}u)" for r, total in totals.items()
                 if r not in self.facts.energy and total > self.facts.jugs.get(r, math.inf)]
        energy = sum(total * self.facts.energy.get(r, 0) for r, total in totals.items())
        if energy > self.facts.charge:
            found.append(f"{energy} charge (a full power cell has {self.facts.charge})")
        return ("It needs " + " and ".join(found) + ": the dispenser runs out, so make less.") if found else ""

    def requirements(self, adds) -> list[list[str]]:
        _, peak, _ = self.solver.simulate([(r, Fraction(b)) for r, b in presses(adds)])
        found = [["dim", f"Use an empty beaker that holds {math.ceil(peak)}u or more."]]
        if problem := self.problem(adds):
            found.append(["warn", problem])
        return found

    def dispenser(self, adds) -> dict:
        return {"h": "From the dispenser, in this order", "rows": [self.row(r, a, True) for r, a in adds]}

    def step(self, step: dict) -> dict:
        made = {"r": step["product"], "a": f"{number(step['amount'])}u", "before": [], "notes": step["notes"]}
        if step["fill"]:
            made["before"] = self.requirements(step["fill"])
            made["groups"] = [self.dispenser(step["fill"])]
        elif add := step["add"]:
            hand = [self.row(r, a) for r, a in add["others"]]
            groups = [self.dispenser(add["adds"])]
            if hand:
                by_hand = {"h": "Put in the beaker first" if add["first"] else "Then add by hand", "rows": hand}
                groups.insert(0 if add["first"] else 1, by_hand)
            made["groups"] = groups
        else:
            made["groups"] = [{"h": "Combine", "rows": [self.row(r, a) for r, a in step["inputs"]]}]
        self.wanted.add(step["product"])
        return made

    def guide(self, guide: dict) -> list[dict]:
        blocks = []
        fetch = [(r, a) for r, a in guide["raw"] if r not in self.solver.base]
        if fetch:
            blocks.append({"card": "Get these first", "rows": [self.row(r, a) for r, a in fetch],
                           "under": [self.source(r)[0] for r, _ in fetch]})
        if not guide["steps"]:
            blocks.append({"note": "No reaction makes this.", "k": "dim"})
        blocks.append({"steps": [self.step(s) for s in guide["steps"]]})
        if len(guide["steps"]) > 1:
            blocks.append({"note": "Make each step in its own beaker, then pour it into the step that uses it. "
                                   "Click a number to tick the step off.", "k": "dim"})
        return blocks

    # ------------------------------------------------------------ one page at one size

    def too_small(self, size: int, what: str = "to make it") -> dict:
        return {"sub": "Does not fit",
                "blocks": [{"note": f"{size}u is too little {what}. Pick a larger container.", "k": "warn"}]}

    def solve(self, reagent: str, size: int) -> dict | None:
        key = reagent, size
        if key not in self.solved:
            self.solved[key] = self.solver.solve(reagent, size)
        return self.solved[key]

    def auto(self, reagent: str, size: int) -> dict:
        if not (recipe := self.solve(reagent, size)):
            return self.too_small(size)
        blocks = [{"note": words, "k": kind} for kind, words in self.requirements(recipe["adds"])]
        blocks.append({"card": "Goes in, in this order", "rows": [self.row(r, a, True) for r, a in recipe["adds"]]})
        return {"sub": f"{number(recipe['yield'])}u", "blocks": blocks}

    def book(self, reagent: str, size: int) -> dict:
        guide = book.guide(self.solver, [(reagent, 1)], size)
        if guide["size"] <= 0:
            return self.too_small(size)
        return {"sub": f"{number(guide['size'])}u in {plural(len(guide['steps']), 'step')}", "blocks": self.guide(guide)}

    def made(self, reaction: str, size: int) -> dict:
        if not (guide := book.craft(self.solver, reaction, size)):
            return self.too_small(size, "for one batch")
        batches = guide["steps"][-1]["batches"]
        blocks = self.guide(guide)
        last = next(b for b in blocks if "steps" in b)["steps"][-1]
        last["title"] = items.MADE[reaction]
        return {"sub": f"{plural(batches, 'batch', 'batches')} in {size}u", "blocks": blocks}

    def kit(self, name: str, size: int) -> dict:
        kit = self.kits[name]
        blocks = [{"note": kit["note"], "k": "alert"}] if kit["note"] else []
        needed: dict[str, Fraction] = {}
        boxes = []
        for position, box in enumerate(kit["containers"], 1):
            parts = book.kit_box(box, size)
            card = {"h": f"Container {position}" if len(kit["containers"]) > 1 else "In one container",
                    "mix": [[readable(self.colour(r)), float(a)] for r, a in parts],
                    "rows": [self.row(r, a) for r, a in parts],
                    "under": [self.source(r)[0] if r in book.SOURCES else "" for r, _ in parts], "before": []}
            for reagent, amount in parts:
                if reagent not in self.solver.base and reagent not in book.SOURCES:
                    needed[reagent] = needed.get(reagent, Fraction(0)) + amount
            if all(r in self.solver.base and a.denominator == 1 for r, a in parts):
                adds = [(r, int(a)) for r, a in parts]
                beaker, _, hazard = self.solver.simulate([(r, Fraction(b)) for r, b in presses(adds)])
                if beaker == dict(parts) and not hazard:
                    card["before"] = self.requirements(adds)
            boxes.append(card)
        blocks.append({"boxes": boxes})
        if needed:
            blocks.append({"card": "Make these before mixing", "rows": [self.row(r, a) for r, a in needed.items()]})
        return {"sub": f"for {size}u containers", "blocks": blocks}

    def pages(self, view: str, key: str) -> dict:
        """Every size's page, each different one kept once."""
        kept: dict[str, int] = {}
        at = [kept.setdefault(json.dumps(getattr(self, view)(key, size), separators=(",", ":")), len(kept))
              for size in SIZES]
        (DATA / "pages" / f"{view}-{slug(key)}.json").write_text(
            f'{{"at":{json.dumps(at, separators=(",", ":"))},"pages":[{",".join(kept)}]}}', encoding="utf-8")

    # ------------------------------------------------------------ the list

    def label(self, view: str, key: str) -> str:
        """In the style of the cookbook's labels when it is a medicine: name, what it heals, overdose."""
        if view == "made":
            return items.MADE[key]
        if view == "kit":
            return self.kits[key]["label"]
        fact = self.facts.reagents[key]
        dose = [f"OD{fact.overdose:g}"] if fact.overdose else []
        best = self.name(key)
        for heals in range(1, len(fact.heals) + 1):
            text = " | ".join([self.name(key), "Heals " + ", ".join(fact.heals[:heals]), *dose])
            best = text if len(text) <= LABEL_LIMIT else best
        return best

    def entry(self, view: str, key: str, beakers: Beakers, hidden: bool = False) -> dict:
        made = {"v": view, "k": key, "id": slug(key), "label": self.label(view, key)}
        if view == "made":
            need = self.need[key]
            colour = self.colour(max(need, key=need.get))
            made |= {"name": items.MADE[key], "section": items.SECTION_OF[key],
                     "under": ", ".join(self.name(r) for r in need), "about": []}
            made["img"] = sprite(TEXTURES / items.PICTURES[key])
        elif view == "kit":
            kit = self.kits[key]
            colour = self.colour(max(kit["containers"][0], key=lambda part: part[1])[0])
            under = ", ".join(dict.fromkeys(self.name(r) for box in kit["containers"] for r, _ in box))
            made |= {"name": key, "section": COOKBOOK, "under": under, "about": [kit["label"], under]}
            made["img"] = beakers(colour)
        else:
            colour = self.colour(key)
            fact = self.facts.reagents[key]
            dose = f"  ·  OD {fact.overdose:g}" if fact.overdose else ""
            made |= {"name": self.name(key), "under": fact.short + dose, "about": [fact.good, fact.bad],
                     "section": SECTIONS.get(self.solver.groups[key][0], OTHER_SECTION), "img": beakers(colour),
                     "good": f"{fact.good} {fact.bad}".strip(), "od": fact.overdose, "desc": fact.description}
        if view == "auto":
            recipes = [self.solve(key, size) for size in SIZES]
            made["yields"] = [float(number(r["yield"])) if r else 0 for r in recipes]
        made["ink"] = readable(colour)
        if hidden:
            made["hidden"] = True
        return made

    def extras(self, entries: list[dict]) -> list[dict]:
        """The curiosities, each card with links to the recipes of what it names."""
        pages = {(e["v"], e["k"]) for e in entries}
        reagents = {}
        for reagent, name in self.solver.names.items():
            page = next((p for p in (("auto", reagent), ("book", reagent)) if p in pages), None)
            if page:
                reagents[reagent.lower()] = reagents[name.replace(" ", "").lower()] = page, name
        made = {r.lower(): (("made", r), words) for r, words in items.MADE.items()}
        sections = json.loads(Path(__file__).with_name("extras.json").read_text(encoding="utf-8"))
        for section in sections:
            cards = []
            for card in section["cards"]:
                found = {}
                for term in re.findall(r"<b>([^<]+)</b>", card):
                    key = re.sub(r"^[\d.]+u? |[ ]\d[\d.]*u?$|\s", "", term).lower()
                    if hit := made.get(key) or reagents.get(key):
                        found[hit[0]] = hit[1]
                if found:
                    links = " &nbsp; ".join(f'<a href="#/{view}/{slug(key)}">{html.escape(n[:1].upper() + n[1:])}</a>'
                                            for (view, key), n in found.items())
                    card = f"{card}<br><b>Recipes:</b> {links}"
                cards.append(card)
            section["cards"] = cards
        return sections


def slug(key: str) -> str:
    return re.sub(r"[^A-Za-z0-9]+", "-", key).strip("-")


def version() -> dict:
    out = subprocess.run(["git", "-C", str(RESOURCES), "log", "-1", "--format=%h %cs"],
                         capture_output=True, text=True, check=True).stdout.split()
    return {"commit": out[0], "date": out[1]}


def main() -> None:
    for folder in (DATA, IMG):
        shutil.rmtree(folder, ignore_errors=True)
    os.makedirs(DATA / "pages")
    IMG.mkdir()
    guide, beakers = Book(), Beakers()

    listed = [*(("auto", r) for r in guide.automatic), *(("book", r) for r in guide.stepped),
              *(("kit", name) for name in guide.kits), *(("made", r) for r in items.MADE)]
    entries = []
    for view, key in listed:
        entries.append(guide.entry(view, key, beakers))
        guide.pages(view, key)

    # A page may list a chemical that has no tile: it gets a page of its own, and so on down.
    done = {key for view, key in listed if view in ("auto", "book")}
    while missing := sorted(r for r in guide.wanted - done
                            if r not in guide.solver.base and r not in book.SOURCES and r in guide.facts.reagents
                            and book.guide(guide.solver, [(r, 1)], 100)["steps"]):
        for reagent in missing:
            done.add(reagent)
            entries.append(guide.entry("book", reagent, beakers, hidden=True))
            guide.pages("book", reagent)

    containers = [{"name": c["name"], "size": c["size"], "img": sprite(c["sprite"])} for c in load_containers()]
    styles = {title: {"colour": colour, "badge": sprite(TEXTURES / badge),
                      "decor": [sprite(TEXTURES / d) for d in decor]}
              for title, (colour, badge, decor) in STYLES.items()}
    index = {
        "sizes": SIZES,
        "version": version(),
        "containers": containers,
        "views": [{"v": v, "name": name, "img": sprite(TEXTURES / path)} for v, name, path in VIEWS],
        "order": {"auto": list(SECTIONS.values()) + [OTHER_SECTION], "book": list(SECTIONS.values()) + [OTHER_SECTION],
                  "kit": [COOKBOOK], "made": list(items.SECTIONS)},
        "styles": styles,
        "reagents": {r: [guide.name(r), readable(guide.colour(r)), beakers(guide.colour(r))]
                     for r in sorted(guide.wanted)},
        "entries": entries,
        "extras": guide.extras(entries),
    }
    (DATA / "index.json").write_text(json.dumps(index, separators=(",", ":")), encoding="utf-8")

    lines = "".join(f"<li><b>{html.escape(folder)}</b>: {html.escape(licence)}. {html.escape(owner)}</li>\n"
                    for folder, (licence, owner) in sorted(credits.items()))
    page = (Path(__file__).with_name("credits.html")).read_text(encoding="utf-8")
    (DOCS / "credits.html").write_text(page.replace("%SPRITES%", lines), encoding="utf-8")
    print(f"{len(entries)} pages, {len(beakers.made)} beakers, "
          f"{sum(f.stat().st_size for f in DATA.rglob('*.json')) / 1e6:.1f} MB of data")


if __name__ == "__main__":
    main()
