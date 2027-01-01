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

import atmos_book
import book
import centrifuge
import grinder
import items
import lab
import plumbing
import tide
from chem import RESOURCES, load_containers, load_game_bundle, presses
from facts import OTHER_SECTION, SECTIONS, Facts

DOCS = Path(__file__).resolve().parent.parent / "docs"
DATA, IMG = DOCS / "data", DOCS / "img"
TEXTURES = RESOURCES / "Textures"
SIZES = list(range(5, 1201, 5))
AIMS = (30, 60, 120, 240)  # The amounts to make at least, the ones chemists usually want.
LABEL_LIMIT = 50  # The hand labeler refuses a longer paste.
FOUND_SECTION = "Found, not mixed"
COOKBOOK = "From the Antagonist's Cookbook"
VIEWS = (("auto", "Dispenser only", "Objects/Specific/Chemistry/beaker.rsi/beaker.png"),
         ("book", "Step by step", "Objects/Misc/books.rsi/book_icon.png"),
         ("plumbing", "Plumbing", "_Starlight/Structures/Piping/Plumbing/plumbers.rsi/reaction_chamber.png"),
         ("learn", "Build & Learn", "_Starlight/Objects/Tools/rpld.rsi/icon.png"),
         ("kit", "Mixes", "Objects/Weapons/Grenades/grenade.rsi/icon.png"),
         ("made", "Items", "Objects/Materials/Sheets/other.rsi/plastic.png"),
         ("grind", "Grinder", "Structures/Machines/grinder.rsi/grinder_beaker_attached.png"),
         ("spin", "Centrifuge", "Structures/Machines/Medical/centrifuge.rsi/base.png"),
         ("hand", "Jug mixing", "Objects/Specific/Chemistry/jug.rsi/icon_empty.png"),
         ("machine", "Machines", "Structures/Machines/mixer.rsi/mixer_empty.png"),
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
    "Plumbing": ("#5999ff", _JOB + "StationEngineer.png",
                 ["_Starlight/Structures/Piping/Plumbing/plumbers.rsi/reaction_chamber.png",
                  "_Starlight/Structures/Piping/Plumbing/plumbers.rsi/synthesizer.png"]),
    "Mixes": ("#b52424", _JOB + "Syndicate.png", ["Objects/Weapons/Grenades/grenade.rsi/icon.png",
                                                  "Objects/Weapons/Grenades/syndgrenade.rsi/icon.png"]),
    "Grinder": ("#3fb9a0", _JOB + "Chemist.png", ["Structures/Machines/grinder.rsi/grinder_beaker_attached.png",
                                                  _SIGN + "chem.png"]),
}
_SPUN = "Structures/Machines/Medical/centrifuge.rsi/base.png"
STYLES |= {
    "Centrifuge": ("#5cc8d7", _JOB + "Chemist.png", [_SPUN, "Objects/Specific/Chemistry/vial.rsi/vial.png"]),
    centrifuge.BLOOD: ("#e05656", _JOB + "MedicalDoctor.png", ["Objects/Specific/Medical/medical.rsi/bloodpack.png", _SPUN]),
    centrifuge.FOOD: ("#e0a93f", _JOB + "Chef.png", ["Objects/Specific/Hydroponics/banana.rsi/produce.png", _SPUN]),
    centrifuge.FUEL: ("#fa7500", _JOB + "Chemist.png", ["Objects/Specific/Chemistry/jug.rsi/icon_empty.png", _SPUN]),
}
_PLUMBER = "_Starlight/Structures/Piping/Plumbing/plumbers.rsi/"
STYLES |= {
    lab.BY_HAND: ("#e0b04f", _JOB + "Chemist.png", ["Structures/Machines/mixer.rsi/mixer_empty.png"]),
    lab.HEAT: ("#f08a5d", _JOB + "Chemist.png", ["Structures/Machines/hotplate.rsi/icon.png", _SPUN]),
    lab.MAKE: ("#6fb1ff", _JOB + "StationEngineer.png", [_PLUMBER + "reaction_chamber.png", _PLUMBER + "synthesizer.png"]),
    lab.MOVE: ("#8fd0c0", _JOB + "StationEngineer.png", [_PLUMBER + "tank.png"]),
    "Machines": ("#e0b04f", _JOB + "Chemist.png", ["Structures/Machines/mixer.rsi/mixer_empty.png"]),
    "Jug mixing": ("#8ec5ff", _JOB + "Chemist.png", ["Objects/Specific/Chemistry/jug.rsi/icon_empty.png"]),
}
_SAME_STYLE = {
    "Step by step": (FOUND_SECTION, "Materials", "Items", "Needs fuel, uranium or plasma", "Materials, soap and contraband",
                     "Machines and production", "Artifacts", "Slime extracts", "Tools and items"),
    SECTIONS["Toxins"]: ("Blasts, smoke and gas", "Heat and gas", "Spill effects"),
    SECTIONS["Botanical"]: ("Food", "Plants", "Floors, breathing and plants", "Plants and produce", "Food and meat"),
    SECTIONS["Medicine"]: ("Soap", "Medical and surgery", "Transformations and revival", "Plain healing and damage"),
    SECTIONS["Narcotics"]: ("Speed, sleep and combat", "Dwarf drinks", "Jokes, voices and hallucinations"),
    OTHER_SECTION: ("Toys and swords", "Cooking", "Gimmicks", "Fire, machines and creatures", "Species quirks",
                    "Not certain", "Plushies and toys", "Creatures"),
    "Dispenser only": ("Made at the dispenser", "Food from mixing"),
    COOKBOOK: ("Weapons, toys and spawns", "Weapons and sabotage"),
    "Plumbing": (plumbing.SECTION, plumbing.BLUEPRINTS, "Power cells"),
    "Grinder": ("Materials and ores",),
}
for _from, _titles in _SAME_STYLE.items():
    STYLES.update(dict.fromkeys(_titles, STYLES[_from]))

UNNAMED = {"BloodChangeling": "Changeling blood"}  # The game gives this one no name.

credits: dict[str, tuple[str, str]] = {}  # rsi folder: (licence, copyright)
# From Tiles/attributions.yml: the floor in the plumbing pictures.
PLATING = ("CC-BY-SA-3.0", "Taken from CEV-Eris commit 8e74e4370f4d5885f15c3f834973b1223ddb8b1b, modified by github user @Flareguy")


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


def sprite(path: Path, tint: tuple[int, int, int] | list[int] | None = None) -> str:
    """Copies the first frame of a game sprite, cut to what is drawn. Returns its address on the site."""
    credit(path)
    meta = path.parent / "meta.json"
    info = json.loads(meta.read_text(encoding="utf-8-sig")) if meta.exists() else {}
    size = info.get("size") or {}
    fw, fh = int(size.get("x", 32)), int(size.get("y", 32))
    rel = path.relative_to(TEXTURES).as_posix().replace(".rsi/", "-").replace("/", "-").lower()
    if tint:
        stem, suffix = rel.rsplit(".", 1)
        rel = f"{stem}-{tint[0]:02x}{tint[1]:02x}{tint[2]:02x}.{suffix}"
    image = Image.open(path).convert("RGBA")
    image = image.crop((0, 0, min(fw, image.width), min(fh, image.height)))
    if tint:
        tinted = ImageChops.multiply(image, Image.new("RGBA", image.size, (*tint, 255)))
        tinted.putalpha(image.getchannel("A"))
        image = tinted
    box = image.getbbox()
    (image.crop(box) if box else image).save(IMG / rel)
    return "img/" + rel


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
        self.made_units: Fraction | int = 0  # What the page built last makes.
        self.solved: dict[tuple[str, int], dict | None] = {}

    def name(self, reagent: str) -> str:
        name = self.solver.names.get(reagent, reagent)
        name = UNNAMED.get(name, name)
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

    def source(self, reagent: str) -> str:
        """Where to get it. Add it to book.FOUND when a game update brings one that is missing."""
        words = book.WHERE[reagent]
        return words[:1].upper() + words[1:]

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
                           "under": [self.source(r) for r, _ in fetch]})
        if not guide["steps"]:
            blocks.append({"note": "No reaction makes this.", "k": "dim"})
        used: Counter = Counter()
        for step in guide["steps"]:
            used.update(dict(step["inputs"]))
        steps = [self.step(s) for s in guide["steps"]]
        for made, step in zip(steps[:-1], guide["steps"]):
            if 0 < used[step["product"]] < step["amount"]:
                left = number(step["amount"] - used[step["product"]])
                made["before"].append(["dim", f"Leaves {left}u over, so that every amount can be measured."])
        blocks.append({"steps": steps})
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

    def again(self, times: int, each) -> list[dict]:
        """For an amount that one go of the recipe cannot make."""
        return [{"note": f"Make this {'twice' if times == 2 else f'{times} times'}: {times} x {number(each)}u = "
                         f"{number(each * times)}u. Keep each go in its own container.", "k": "alert"}] if times > 1 else []

    def auto(self, reagent: str, size: int, aim: int = 0) -> dict:
        times, recipe = self.at_least(reagent, aim) if aim else (1, self.solve(reagent, size))
        if not recipe:
            return self.too_small(size)
        self.made_units = recipe["yield"] * times
        blocks = self.again(times, recipe["yield"])
        blocks += [{"note": words, "k": kind} for kind, words in self.requirements(recipe["adds"])]
        blocks.append({"card": "Goes in, in this order", "rows": [self.row(r, a, True) for r, a in recipe["adds"]]})
        return {"sub": f"{number(self.made_units)}u", "blocks": blocks}

    def at_least(self, reagent: str, aim: int) -> tuple[int, dict]:
        """The smallest batch that makes the amount or more, or two goes of half of it if that wastes much less."""
        key = reagent, -aim
        if key not in self.solved:
            one, half = (self.solver.at_least(reagent, amount, SIZES[-1]) for amount in (aim, math.ceil(aim / 2)))
            self.solved[key] = (2, half) if one["yield"] * 4 > aim * 5 and half["yield"] * 2 == aim else (1, one)
        return self.solved[key]

    def book(self, reagent: str, size: int, reaction: dict | None = None, aim: int = 0) -> dict:
        guide, times = (book.at_least(self.solver, reagent, aim, SIZES[-1], reaction) if aim
                        else (book.guide(self.solver, [(reagent, 1)], size, reaction), 1))
        if guide["size"] <= 0:
            return self.too_small(size)
        self.made_units = guide["size"] * times
        return {"sub": f"{number(self.made_units)}u in {plural(len(guide['steps']), 'step')}",
                "blocks": self.again(times, guide["size"]) + self.guide(guide)}

    def made(self, reaction: str, size: int, aim: int = 0) -> dict:
        if not (guide := book.craft(self.solver, reaction, SIZES[-1] if aim else size, aim)):
            return self.too_small(size, "for one batch")
        size = self.made_units = guide["size"] if aim else size
        batches = guide["steps"][-1]["batches"]
        blocks = self.guide(guide)
        last = next(b for b in blocks if "steps" in b)["steps"][-1]
        last["title"] = items.MADE[reaction]
        return {"sub": f"{plural(batches, 'batch', 'batches')} in {number(size)}u", "blocks": blocks}

    def kit(self, name: str, size: int) -> dict:
        kit = self.kits[name]
        self.made_units = size
        blocks = [{"note": kit["note"], "k": "alert"}] if kit["note"] else []
        needed: dict[str, Fraction] = {}
        boxes = []
        for position, box in enumerate(kit["containers"], 1):
            parts = book.kit_box(box, size)
            card = {"h": f"Container {position}" if len(kit["containers"]) > 1 else "In one container",
                    "mix": [[readable(self.colour(r)), float(a)] for r, a in parts],
                    "rows": [self.row(r, a) for r, a in parts],
                    "under": [self.source(r) if r in book.WHERE else "" for r, _ in parts], "before": []}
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

    # ------------------------------------------------------------ the same page in parts

    def parts(self, reagent: str, amount) -> list:
        self.wanted.add(reagent)
        return [reagent, plural(int(amount), "part")]

    def ratio(self, view: str, key: str, reaction: dict | None) -> dict:
        if view == "kit":
            boxes = []
            for position, box in enumerate(self.kits[key]["containers"], 1):
                common = math.gcd(*(a for _, a in box))
                boxes.append({"h": f"Container {position}",
                              "mix": [[readable(self.colour(r)), a // common] for r, a in box],
                              "rows": [self.parts(r, a // common) for r, a in box], "under": [], "before": []})
            return {"sub": "in parts, for any amount", "blocks": [{"boxes": boxes}]}
        if view == "made":
            steps = book.ratios(self.solver, "", next(r for r in self.solver.reactions if r["id"] == key))
        else:
            steps = book.ratios(self.solver, key, reaction or self.recipes(key)[0])
        cards = []
        for step in steps:
            self.wanted.add(step["product"])
            cards.append({"r": step["product"], "a": f"makes {number(step['amount'])}" if step["amount"] else "",
                          "groups": [{"h": "Combine", "rows": [self.parts(r, a) for r, a in step["inputs"]]}],
                          "before": [], "notes": step["notes"]})
        if view == "made":
            cards[-1]["title"] = items.MADE[key]
        return {"sub": "in parts, for any amount", "blocks": [{"steps": cards}]}

    # ------------------------------------------------------------ other ways to make it

    def recipes(self, reagent: str) -> list[dict]:
        """The first of those that read the same: the bloods of some species share a name."""
        found = {frozenset(self.name(k) for k in r["need"]): r for r in reversed(book.recipes(self.solver, reagent))}
        return [r for r in book.recipes(self.solver, reagent) if r in found.values()]

    def variants(self, reagent: str) -> list[dict]:
        """[{id, name}] of each recipe, named after what only some of them use. The first is the page's own."""
        found = self.recipes(reagent)
        if len(found) < 2:
            return []
        shared = set.intersection(*(set(r["need"]) for r in found))
        return [{"id": slug(r["id"]) if i else "",
                 "name": " + ".join(self.name(k) for k in r["need"] if k not in shared) or "Plain"}
                for i, r in enumerate(found)]

    def pages(self, view: str, key: str) -> None:
        """A file for each way to make it: every size's page, each different one kept once, and the ratios."""
        others = self.recipes(key)[1:] if view in ("auto", "book") else []
        for reaction in (None, *others):
            kept: dict[str, int] = {}
            at, yields, aims = [], [], []
            for size in SIZES:
                self.made_units = 0
                page = self.book(key, size, reaction) if reaction else getattr(self, view)(key, size)
                at.append(kept.setdefault(json.dumps(page, separators=(",", ":")), len(kept)))
                yields.append(float(number(self.made_units)))
            for aim in AIMS:
                page = (self.kit(key, aim) if view == "kit" else self.book(key, aim, reaction, aim) if view == "book" or reaction
                        else getattr(self, view)(key, aim, aim))
                if self.made_units < aim:
                    raise ValueError(f"{key}: {number(self.made_units)}u is less than the {aim}u asked for")
                aims.append(kept.setdefault(json.dumps(page, separators=(",", ":")), len(kept)))
            rest = json.dumps({"at": at, "yields": yields, "aims": aims, "ratio": self.ratio(view, key, reaction)},
                              separators=(",", ":"))
            name = f"{view}-{slug(key)}" + (f".{slug(reaction['id'])}" if reaction else "")
            (DATA / "pages" / f"{name}.json").write_text(
                f'{rest[:-1]},"pages":[{",".join(kept)}]}}', encoding="utf-8")

    def found(self, reagent: str) -> None:
        """The file of a chemical that is found instead of made: the same page at every size."""
        page = {"sub": "Found, not mixed",
                "blocks": [{"card": "Where to get it", "rows": [], "text": self.source(reagent)}]}
        (DATA / "pages" / f"book-{slug(reagent)}.json").write_text(json.dumps(
            {"at": [0] * len(SIZES), "yields": [0] * len(SIZES), "aims": [0] * len(AIMS), "ratio": page, "pages": [page]},
            separators=(",", ":")), encoding="utf-8")

    def builds(self) -> dict:
        """Every plumbing build. The page puts them together in the browser: there are thousands of blueprints."""
        reactors = [*plumbing.GROUPS["reactors"], *(r for plan in plumbing.PLANS.values() for r in plan["reactors"])]
        plans = [*plumbing.GROUPS["builds"].values(), *plumbing.PLANS.values()]
        self.wanted |= {r["makes"] for r in reactors} | {asked for r in reactors for asked, _ in r["needs"]}
        hand = sorted({r for plan in plans for r in plan["byHand"]})
        return {"plans": plumbing.PLANS, "groups": plumbing.GROUPS, "shapes": plumbing.SHAPES,
                "sets": [{"id": plumbing.key_of(made), "name": name} for name, made in plumbing.SETS],
                "where": {r: plumbing.where(self.solver, r) for r in hand},
                "effects": plumbing.EFFECTS, "notPossible": plumbing.NOT_POSSIBLE,
                "holds": {"filter": plumbing.FILTER_HOLDS, "input": plumbing.INPUT_HOLDS, "dispenser": plumbing.DISPENSER_HOLDS}}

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
            if fact.doses:
                made |= {"doses": fact.doses, "lasts": number(fact.lasts)}
        if view == "plumbing":
            made["under"] = plumbing.summary(key, self.name)
            if key not in plumbing.PLANS:
                made["section"] = plumbing.SECTION
            for effect in ("good", "od", "doses", "lasts"):  # The recipe's own page says these.
                made.pop(effect, None)
        if view in ("auto", "book") and (variants := self.variants(key)):
            made["variants"] = variants
        if view == "auto":
            recipes = [self.solve(key, size) for size in SIZES]
            made["yields"] = [float(number(r["yield"])) if r else 0 for r in recipes]
            made["aims"] = [float(number(recipe["yield"] * times)) for times, recipe in (self.at_least(key, a) for a in AIMS)]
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
              *(("plumbing", r) for r in (*guide.automatic, *guide.stepped)),
              *(("kit", name) for name in guide.kits), *(("made", r) for r in items.MADE)]
    for picture in plumbing.FOLDER.glob("*.png"):
        shutil.copy(picture, IMG / f"plumbing-{picture.name}")
    for part in ("_Starlight/Structures/Piping/Plumbing/fluid_ducts.rsi", "_Starlight/Structures/Machines/smart_dispenser.rsi"):
        credit(TEXTURES / part / "meta.json")
    credits["Tiles/plating.png"] = PLATING
    entries = []
    for view, key in listed:
        entries.append(guide.entry(view, key, beakers))
        if view != "plumbing":
            guide.pages(view, key)
    (DATA / "plumbing.json").write_text(json.dumps(guide.builds(), separators=(",", ":")), encoding="utf-8")

    spun = centrifuge.load_centrifuge(guide.solver, guide.name)
    guide.wanted.update(r for recipe in spun for r in (*(k for k, _ in recipe["need"]), *recipe["with"]))

    # A page may list a chemical that has no tile: it gets a page of its own, and so on down.
    done = {key for view, key in listed if view in ("auto", "book")}
    while missing := sorted(r for r in guide.wanted - done
                            if r not in guide.solver.base and r not in book.SOURCES and r in guide.facts.reagents
                            and book.guide(guide.solver, [(r, 1)], 100)["steps"]):
        for reagent in missing:
            done.add(reagent)
            entries.append(guide.entry("book", reagent, beakers, hidden=True))
            guide.pages("book", reagent)

    for reagent in sorted(guide.wanted & set(book.WHERE)):
        entries.append(guide.entry("book", reagent, beakers)
                       | {"section": FOUND_SECTION, "under": guide.source(reagent)})
        guide.found(reagent)

    # Add grinder items after hidden/found recipe pages so grinder-only reagents
    # enter index["reagents"] without pulling food/drink reactions into Step by step.
    grind_items = grinder.load_grinder(RESOURCES, guide.solver)
    grinder_data: dict[str, dict] = {}
    for item in grind_items:
        grind_list, juice_list = item["grind"], item["juice"]
        for r, _ in (*grind_list, *juice_list):
            guide.wanted.add(r)
        top = (grind_list or juice_list)[0][0]
        colour = guide.colour(top)
        parts_under = []
        yield_parts = []
        mode_words = []
        if grind_list:
            parts_under.append("Grind: " + ", ".join(guide.name(r) for r, _ in grind_list))
            yield_parts.append(f"{number(sum(q for _, q in grind_list))}u")
            mode_words.append("grind")
        if juice_list:
            parts_under.append("Juice: " + ", ".join(guide.name(r) for r, _ in juice_list))
            yield_parts.append(f"{number(sum(q for _, q in juice_list))}u")
            mode_words.append("juice")
        all_reagents = [r for r, _ in (*grind_list, *juice_list)]
        about = [", ".join(dict.fromkeys(guide.name(r) for r in all_reagents)),
                 " ".join(dict.fromkeys(all_reagents)),
                 " ".join(mode_words),
                 item["section"]]
        entry = {
            "v": "grind",
            "k": item["id"],
            "id": slug(item["id"]),
            "name": item["name"],
            "section": item["section"],
            "under": " · ".join(parts_under),
            "about": about,
            "img": sprite(Path(item["sprite"]), item["tint"]),
            "ink": readable(colour),
            "yield": " / ".join(yield_parts),
        }
        if item["desc"]:
            entry["desc"] = item["desc"]
        entries.append(entry)
        data_row: dict = {}
        if grind_list:
            data_row["g"] = grind_list
        if juice_list:
            data_row["j"] = juice_list
        if item["stack"]:
            data_row["s"] = True
        if item["produce"]:
            data_row["p"] = True
        grinder_data[item["id"]] = data_row
    (DATA / "grinder.json").write_text(json.dumps(grinder_data, separators=(",", ":")), encoding="utf-8")

    spin_data = {}
    for recipe in spun:
        made = [r for r, _ in recipe["products"]]
        guide.wanted.update(made)
        names = ", ".join(guide.name(r) for r in made)
        entries.append({
            "v": "spin", "k": recipe["id"], "id": slug(recipe["id"]), "name": recipe["name"], "section": recipe["section"],
            "under": names, "about": [names, " ".join((*made, *(r for r, _ in recipe["need"]))), "centrifuge spin", recipe["section"]],
            "img": beakers(guide.colour(recipe["main"])), "ink": readable(guide.colour(recipe["main"]))})
        row = spin_data[recipe["id"]] = {k: recipe[k] for k in ("need", "products", "vials")}
        for vial in row["vials"].values():
            vial.pop("went")
        if recipe["with"]:
            row["with"] = recipe["with"]
        if centrifuge.DROPS in recipe["effects"]:
            row["drops"] = [items.MADE[recipe["id"]], f"#/made/{slug(recipe['id'])}", sprite(TEXTURES / items.PICTURES[recipe["id"]])]
        if "Explosion" in recipe["effects"]:
            row["bang"] = True
    (DATA / "centrifuge.json").write_text(json.dumps(spin_data, separators=(",", ":")), encoding="utf-8")
    machine, vial = TEXTURES / "Structures/Machines/Medical/centrifuge.rsi", TEXTURES / "Objects/Specific/Chemistry/vial.rsi"
    for part in (machine / "base-spinning.png", vial / "icon_open.png", *(vial / f"fill-{n}.png" for n in range(1, 7))):
        credit(part)
        shutil.copy(part, IMG / f"{part.parent.stem}-{part.name}")  # Whole: the page lays them over each other.

    # Build Atmos reference data after hidden/found Chem recipe loops so gas reagents
    # enter index["reagents"] without pulling extra Chem pages.
    atmos = atmos_book.load_atmos(RESOURCES, sprite_fn=sprite, lessons_path=DOCS / "atmos/lessons.json")
    atmos["icons"] = {
        "rpd": sprite(TEXTURES / "_Starlight/Objects/Tools/rpd.rsi/icon.png"),
        "freezer": sprite(TEXTURES / "Structures/Piping/Atmospherics/thermomachine.rsi/freezerOn.png"),
        "fire": sprite(TEXTURES / "Interface/Alerts/Fire/fire.png"),
        "airalarm": next((r["img"] for r in atmos["rpd"] if r["id"] == "AirAlarm"), ""),
        "filter": next((r["img"] for r in atmos["rpd"] if r["id"] == "FilterGas"), ""),
        "mixer": next((r["img"] for r in atmos["rpd"] if r["id"] == "MixerGasMolar"), ""),
        "canister": sprite(TEXTURES / "Structures/Storage/canister.rsi/blue.png"),
        "metalHydrogen": sprite(TEXTURES / "Objects/Materials/ingots.rsi/hydrogen.png"),
    }
    for gas in atmos["gases"]:
        reagent_id = gas.get("reagent")
        if reagent_id and reagent_id in guide.solver.names:
            guide.wanted.add(reagent_id)
    (DATA / "atmos.json").write_text(json.dumps(atmos, separators=(",", ":")), encoding="utf-8")

    tiles, machines = lab.load_lab(RESOURCES, guide, sprite, slug)
    entries += tiles
    (DATA / "machines.json").write_text(json.dumps({"pages": machines, "stock": lab.stock(RESOURCES)}, separators=(",", ":")), encoding="utf-8")

    den = tide.load_tide(RESOURCES, guide, beakers, sprite, readable, slug, IMG, credit)
    (DATA / "tide.json").write_text(json.dumps(den, separators=(",", ":")), encoding="utf-8")  # Loaded only when it is opened.

    containers = [{"name": c["name"], "size": c["size"], "img": sprite(c["sprite"])} for c in load_containers()]
    styles = {title: {"colour": colour, "badge": sprite(TEXTURES / badge),
                      "decor": [sprite(TEXTURES / d) for d in decor]}
              for title, (colour, badge, decor) in STYLES.items()}
    index = {
        "sizes": SIZES,
        "aims": AIMS,
        "version": version(),
        "containers": containers,
        "views": [{"v": v, "name": name, "img": sprite(TEXTURES / path)} for v, name, path in VIEWS],
        "order": {"auto": list(SECTIONS.values()) + [OTHER_SECTION], "book": [*SECTIONS.values(), OTHER_SECTION, FOUND_SECTION],
                  "plumbing": [plumbing.BLUEPRINTS, *SECTIONS.values(), OTHER_SECTION, plumbing.SECTION],
                  "kit": [COOKBOOK], "made": list(items.SECTIONS), "grind": grinder.SECTIONS, "spin": centrifuge.SECTIONS,
                  "machine": lab.SECTIONS, "hand": [*SECTIONS.values(), OTHER_SECTION]},
        "styles": styles,
        "reagents": {r: [guide.name(r), readable(guide.colour(r)), beakers(guide.colour(r))]
                     for r in sorted(guide.wanted)},
        "entries": entries,
        "extras": guide.extras(entries),
        "tide": [len(den["good"]), len(den["rest"])],
        "lessons": json.loads((DOCS / "build/lessons.json").read_text(encoding="utf-8")),  # From gen/sandbox.py.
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
