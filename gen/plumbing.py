"""The Plumbing tab: which machines make a chemical, what each reactor asks for and what is brought by hand.

The plans and pictures in the plumbing folder come from SS14-Plumbing, which runs every build with the game's rules.
After a game update: python plumbing.py
"""
from __future__ import annotations

import json
import math
import shutil
import subprocess
import sys
import tempfile
from fractions import Fraction
from pathlib import Path

import book
from chem import Solver

FOLDER = Path(__file__).with_name("plumbing")
_FILE = FOLDER / "plans.json"
_DATA = json.loads(_FILE.read_text(encoding="utf-8")) if _FILE.exists() else {
    "plans": {}, "groups": {"medicines": [], "reactors": [], "builds": {}}, "shapes": {}}
PLANS: dict[str, dict] = _DATA["plans"]
GROUPS: dict = _DATA["groups"]  # Builds that make several medicines at once.
SHAPES: dict[str, dict] = _DATA["shapes"]  # Of each picture: its size in tiles and where each machine is.
MEDICINES: list[str] = GROUPS["medicines"]
_LESSONS = FOLDER / "lessons.json"
LESSONS: list[dict] = json.loads(_LESSONS.read_text(encoding="utf-8")) if _LESSONS.exists() else []  # Of the sandbox.
FILTER_HOLDS = 10
# The ready-made picks: (name, medicines). A blueprint's key is a number with a bit for each medicine it makes.
SETS = (("Brute set", ("Bicaridine", "Lacerinol", "Puncturase", "Bruizine")),
        ("Burn set", ("Dermaline", "Leporazine", "Insuzine", "Pyrazine")),
        ("Bic and derm", ("Bicaridine", "Dermaline")),
        ("Everyday set", ("Bicaridine", "Dermaline", "DexalinPlus", "Dylovene", "Inaprovaline")),
        ("Whole medbay", ("Bicaridine", "Lacerinol", "Puncturase", "Bruizine", "Dermaline", "Leporazine", "Insuzine",
                          "Pyrazine", "DexalinPlus", "Dylovene")))
BLUEPRINTS = "Blueprints"
SECTION = "Not possible with plumbing"
NOT_POSSIBLE = "It has to be stirred, shaken or spun, and no plumbing machine does that. Make it by hand."
INPUT_HOLDS = 100
DISPENSER_HOLDS = 240  # Of each chemical.
EFFECTS = {"Explosion": "This reaction explodes. Build it far from people, or make it by hand.",
           "CreateGas": "This reaction also lets out gas. Wear internals near the reactor."}


def _counted(count: int, word: str) -> str:
    return f"{count} {word}{'s' * (count != 1)}"


def summary(target: str, name) -> str:
    """The line under a tile."""
    if not (plan := PLANS.get(target)):
        return "Make it by hand"
    hand = ", ".join(map(name, plan["byHand"]))
    return _counted(len(plan["reactors"]), "reactor") + (f"  ·  bring {hand}" if hand else "  ·  runs by itself")


def key_of(medicines) -> str:
    return str(sum(1 << MEDICINES.index(m) for m in medicines))


def medicines_of(key: str) -> list[str]:
    return [m for i, m in enumerate(MEDICINES) if int(key) >> i & 1]


def blueprints() -> dict[str, str]:
    """The key and name of each tile of the Blueprints section."""
    return {"0": "Pick your medicines"} | {key_of(made): name for name, made in SETS} if MEDICINES else {}


def blueprint_plan(key: str) -> tuple[dict | None, str]:
    """The build for a pick of medicines, or None and why there is none."""
    picked = medicines_of(key)
    if not picked:
        return None, "Pick what you want to make. You get the smallest build that makes all of it."
    if len(picked) == 1:
        return PLANS[picked[0]], ""
    if len(picked) > FILTER_HOLDS:
        return None, f"An inline filter lets through {FILTER_HOLDS} chemicals at most. Take {len(picked) - FILTER_HOLDS} out."
    if not (found := GROUPS["builds"].get(key)):
        return None, "No build for these worked every time in the simulator. Take one out."
    return found | {"reactors": [GROUPS["reactors"][i] for i in found["reactors"]]}, ""


def _batches(plan: dict, targets: list[str], size: int) -> tuple[dict[str, int], dict[str, Fraction], dict[str, Fraction]]:
    """Batches of each reactor for the amount wanted, what goes into them, and how much of that is not used up.

    A reactor only starts once it has everything it asked for, so nothing less than a whole batch counts.
    """
    wanted, stays = {target: Fraction(size) for target in targets}, {}
    batches = {}
    for reactor in reversed(plan["reactors"]):  # Each comes after the ones that make its ingredients.
        times = batches[reactor["makes"]] = math.ceil(wanted[reactor["makes"]] / Fraction(str(reactor["gives"])))
        kept = {r: Fraction(str(a)) for r, a in reactor["keeps"]}
        for reagent, asked in reactor["needs"]:
            stay = kept.get(reagent, Fraction(0))
            wanted[reagent] = wanted.get(reagent, Fraction(0)) + (Fraction(str(asked)) - stay) * times + stay
            if stay:
                stays[reagent] = stays.get(reagent, Fraction(0)) + stay
    return batches, wanted, stays


def where(solver: Solver, reagent: str) -> str:
    """Where to get a chemical that is brought by hand."""
    words = "from the chem dispenser" if reagent in solver.base else book.WHERE.get(reagent, "make it first").rstrip(".")
    return words[:1].upper() + words[1:] + "."


def page(solver: Solver, plan: dict, targets: list[str], size: int, name) -> dict:
    """Everything the page says about a build. Machines are numbered like in the picture."""
    reactors = plan["reactors"]
    made = {r["makes"] for r in reactors}
    loop = any(asked in made for r in reactors for asked, _ in r["needs"])  # A reactor that needs another one's product.
    batches, wanted, stays = _batches(plan, targets, size)
    first = len(plan["synthesizers"]) + len(plan["byHand"]) + 1
    asks = [{"number": first + i, "makes": r["makes"], "gives": r["gives"], "batches": batches[r["makes"]],
             "kelvin": r["kelvin"], "heat": f"{r['kelvin']:g} K" if r["kelvin"] else "", "asks": r["needs"]} for i, r in enumerate(reactors)]
    everything = ", ".join(map(name, targets))
    machines = [
        *({"makes": r, "is": "Synthesizer", "tip": [f"Set it to {name(r)}"]} for r in plan["synthesizers"]),
        *({"makes": r, "is": "Input", "tip": [f"Pour {name(r)} into it"]} for r in plan["byHand"]),
        *({"makes": r["makes"], "is": "Reactor", "sets": r["asks"], "kelvin": r["kelvin"],
           "tip": [*(f"{name(asked)}: {amount:g}u" for asked, amount in r["asks"]),
                   f"Temperature: {r['heat'] or 'leave as it is'}"]} for r in asks),
        *([{"makes": targets[0] if len(targets) == 1 else None, "is": "Inline filter", "tip": [f"Add only {everything}"],
            "sets": [(target, None) for target in targets], "kelvin": None}] if loop else []),
        {"makes": None, "is": "Smart dispenser", "tip": [f"Fills with {everything}"]}]

    hand = []
    for reagent in plan["byHand"]:
        words = where(solver, reagent)
        if stay := stays.get(reagent):
            words += f" {float(stay):g}u of it stays in the reactor and is never used up."
        if wanted[reagent] > INPUT_HOLDS:
            words += f" An input holds {INPUT_HOLDS}u, so refill it."
        hand.append((reagent, wanted[reagent], words))

    joining = ["Copy the picture. A white square or an arrow is where two pieces are joined: turn each "
               "one so that it joins there. Dark ends join nothing. Red arrows go into a machine and blue ones come out.",
               "Pick the chemical in each synthesizer." if plan["synthesizers"] else "",
               f"Add only {everything} to the inline filter. It is the only way out: all the rest goes round until a reactor takes it."
               if loop else "",
               f"Set {'each reactor' if len(reactors) > 1 else 'the reactor'}: the chemicals, the amounts and the temperature.",
               "Pour what you brought into its input." if plan["byHand"] else ""]

    makes = batches[targets[0]] * Fraction(str(next(r["gives"] for r in reactors if r["makes"] == targets[0]))) \
        if len(targets) == 1 else Fraction(size)
    each = " of each" * (len(targets) > 1)
    found = {e for r in reactors for e in r["effects"]}
    notes = [words for effect, words in EFFECTS.items() if effect in found]
    if makes > DISPENSER_HOLDS:
        notes.append(f"The smart dispenser holds {DISPENSER_HOLDS}u of a chemical: empty it as it fills.")
    shape = f"{len(plan['synthesizers'])}-{len(plan['byHand'])}-{len(reactors)}-{int(loop)}"
    width, height = SHAPES[shape]["size"]
    return {
        "makes": makes,
        "amount": f"{float(makes):g}u{each}",
        "sub": f"{width} x {height} tiles" if each else
               f"{float(makes):g}u in {batches[targets[0]]} batch{'es' * (batches[targets[0]] != 1)}",
        "need": ", ".join(_counted(n, word) for n, word in (
            (len(plan["synthesizers"]), "synthesizer"), (len(plan["byHand"]), "input"), (len(reactors), "reactor"),
            (int(loop), "inline filter"), (1, "smart dispenser")) if n),
        "shape": shape,
        "machines": machines,
        "reactors": asks,
        "hand": hand,
        "joining": [words for words in joining if words],
        "notes": notes,
        "time": f"Tested in the simulator: the first 60u{each} take about {_minutes(plan['seconds'])}.",
    }


def _minutes(seconds: int) -> str:
    return f"{seconds} seconds" if seconds < 90 else f"{round(seconds / 60)} minutes"


def main() -> None:
    """Works every plan out again, with the recipes the guides pick."""
    from chem import load_game_bundle
    solver, _ = load_game_bundle()
    automatic = solver.craftable()
    targets = sorted({*automatic, *book.entries(solver, automatic)})
    made: dict[str, str | None] = {}
    queue = list(targets)
    while queue:
        reagent = queue.pop()
        if reagent in made:
            continue
        reaction = next(iter(book.recipes(solver, reagent)), None)
        made[reagent] = reaction and reaction["id"]
        if reaction:
            queue += [*reaction["need"], *reaction["catalysts"]]
    project = next(p / "SS14-Plumbing" for p in FOLDER.parents if (p / "SS14-Plumbing").is_dir())
    with tempfile.TemporaryDirectory() as temporary:
        recipes = Path(temporary) / "recipes.json"
        recipes.write_text(json.dumps({"targets": targets, "made": made}), encoding="utf-8")
        subprocess.run([sys.executable, project / "gen/plans.py", recipes, FOLDER], check=True)
    shutil.copy(project / "dist/lessons.json", _LESSONS)


if __name__ == "__main__":
    main()
