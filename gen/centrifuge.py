"""The Centrifuge tab: every reaction that needs spinning, with what a full vial of it gives.

They are read from the game's reactions, so one that also has an easier recipe is not left out. What comes out is worked
out the way the machine does it (SharedSolutionContainerMixerSystem): the whole vial reacts until nothing more happens.
"""
from __future__ import annotations

import math
from fractions import Fraction

from chem import MAX_ITERATIONS, ROOM_TEMP, Solver

CATEGORY = "Centrifuge"
DROPS = "SpawnEntity"  # The effect that leaves an item: as many as there were whole batches.
VIALS = (15, 30)  # A mini vial and a vial. Nothing else fits in the machine, and the paper one holds 30u.
SPIN_SECONDS = 10
BLOOD, FOOD, FUEL = "Blood", "Food and drinks", "Chemicals and fuels"
SECTIONS = [BLOOD, FOOD, FUEL]
# What the game groups under something else, or under nothing.
_SECTION_OF = {"BloodChangeling": BLOOD, "JuiceBanana": FOOD, "Fiber": FUEL, "Oil": FUEL, "NuclearCola": FOOD, "Allicin": FOOD, "Nutriment": FOOD,
               "Vitamin": FOOD}
# Two species' bloods have one name in the game.
WHOSE = {"AvaliBlood": "avali", "ResomiBlood": "resomi"}


def reactions(solver: Solver) -> list[dict]:
    return [r for r in solver.reactions if CATEGORY in r["mixer"]]


def spin(solver: Solver, vial: dict[str, Fraction]) -> tuple[dict[str, Fraction], list[str]]:
    """What is in the vial after a spin, and the reactions that went off, in order."""
    vial, went = dict(vial), []
    for _ in range(MAX_ITERATIONS):
        for r in solver.reactions:  # Already in the game's order.
            if set(r["mixer"]) - {CATEGORY} or not r["need"] or not r["min_temp"] <= ROOM_TEMP <= r["max_temp"]:
                continue
            if any(k not in vial for k in (*r["need"], *r["catalysts"])):
                continue
            if r["quantized"] and any(vial[k] < v for k, v in r["catalysts"].items()):
                continue
            units = min(vial[k] / v for k, v in r["need"].items())
            units = Fraction(math.floor(units)) if r["quantized"] else Fraction(math.floor(units * 100), 100)
            if not units:
                continue
            for k, v in r["need"].items():
                vial[k] -= v * units
                if not vial[k]:
                    del vial[k]
            for k, v in r["products"].items():
                vial[k] = vial.get(k, Fraction(0)) + v * units
            went.append(r["id"])
            break
        else:
            break
    return vial, went


def load(solver: Solver, r: dict, holds: int) -> dict[str, Fraction] | None:
    """The most that goes in a vial without spilling when it is spun, in fives unless that wastes over a quarter.

    A reaction that drops an item is spun for the item, one for each whole batch: then the vial is filled, spill or not.
    """
    drops = DROPS in r["effects"]
    best: dict[int, tuple[Fraction, dict]] = {}
    for pace in (5, 1):
        batch = Fraction(math.lcm(*((v / pace).denominator for v in r["need"].values())),
                         math.gcd(*((v / pace).numerator for v in r["need"].values())))
        for count in range(math.ceil(holds / (batch * sum(r["need"].values()))), 0, -1):
            vial = {k: v * batch * count for k, v in r["need"].items()}
            # A catalyst only has to be there: the game does not ask for more.
            vial |= {k: Fraction(pace) for k in r["catalysts"] if k not in vial}
            if max(sum(vial.values()), 0 if drops else sum(spin(solver, vial)[0].values())) <= holds:
                best[pace] = sum(vial[k] for k in r["need"]), vial
                break
    if not best:
        return None
    return best[5][1] if 5 in best and best[5][0] * 4 >= best[1][0] * 3 else best[1][1]


def _list(amounts: dict[str, Fraction]) -> list[list]:
    return [[k, round(float(v), 2)] for k, v in sorted(amounts.items(), key=lambda part: (-part[1], part[0]))]


def load_centrifuge(solver: Solver, name) -> list[dict]:
    """Each recipe with its parts and a mini vial's and a vial's worth, by section and name."""
    found = []
    for r in reactions(solver):
        inputs = sorted(r["need"], key=lambda k: (-r["need"][k], k))
        vials = {}
        for holds in VIALS:
            vial = load(solver, r, holds)
            if not vial:
                continue
            after, went = spin(solver, vial)
            left = {k: v for k, v in after.items() if k in r["catalysts"]}
            vials[holds] = {"in": _list(vial), "out": _list({k: v for k, v in after.items() if k not in left}),
                            "left": _list(left), "times": float(min(vial[k] / r["need"][k] for k in r["need"])),
                            "went": went}
        main = inputs[0]
        found.append({
            "id": r["id"], "main": main,
            "name": " + ".join(name(k) + (f" ({WHOSE[k]})" if k in WHOSE else "") for k in inputs),
            "section": _SECTION_OF.get(main) or (BLOOD if solver.groups[main][0] == "Biological" else FUEL),
            "need": _list(r["need"]), "with": sorted(r["catalysts"]), "products": _list(r["products"]),
            "effects": r["effects"], "vials": vials,
        })
    found.sort(key=lambda recipe: (SECTIONS.index(recipe["section"]), recipe["name"].lower()))
    return found


if __name__ == "__main__":
    from chem import load_game_bundle
    game, _ = load_game_bundle()
    for recipe in load_centrifuge(game, lambda k: game.names.get(k, k)):
        print(recipe["section"], "|", recipe["name"], "|", recipe["vials"])
