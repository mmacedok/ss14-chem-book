"""Step by step guides for what the dispenser cannot make alone, and the cookbook's mixes."""
from __future__ import annotations

import itertools
import math
from fractions import Fraction

from chem import ROOM_TEMP, Solver, _clicks_tuple, presses

# Where things come from when the dispenser does not have them. These win over any reaction.
SOURCES = {
    "Plasma": "grind plasma sheets in the reagent grinder. Salvage and cargo have them",
    "Uranium": "grind uranium in the reagent grinder. Salvage and cargo have it",
    "Vestine": "the syndicate Chemical Synthesis Kit from the uplink (4 TC, 60u)",
    "Blood": "draw it from a person or an animal with a syringe",
    "WeldingFuel": "drain a welding fuel tank",
    "Water": "any sink or water tank",
    "Zinc": "juice a power cell, or grind brass sheets",
    "Brass": "grind a saxophone or another wind instrument",
    "GroundBee": "grind a bee or a bee plushie",
    "Enzyme": "the universal enzyme bottle from the kitchen's ChefVend, or grow bungo (exotic seeds "
              "crate)",
    "Fiber": "grind cloth, paper or clothing, or grow cotton (seeds in the MegaSeed)",
    "Coffee": "the coffee jug in the drink dispenser",
    "UncookedAnimalProteins": "grind raw meat, or grow meatwheat (a mutation of wheat)",
    "Slime": "draw it from a slime person with a syringe",
    "ZombieBlood": "draw it from a zombie with a syringe: only when there is an outbreak",
    "Acrileni": "grow resinfera (seeds in botany's MegaSeed) and grind it",
    "Aloe": "grow aloe (seeds in botany's MegaSeed) and grind it",
    "Artifexium": "grind artifact fragments from science, or anomaly berries (rare seeds)",
    "CarpoToxin": "grind raw carp meat, or grow koibeans (a mutation of soybeans)",
    "DevilJuice": "grow devilish apples (a mutation of apples) and grind them",
    "Histamine": "grow nettles and grind them. Seeds: the exotic seeds crate, sometimes the botanist's "
                 "locker",
    "JuiceBanana": "juice bananas. Botany grows them",
    "Omnizine": "an omnizine bottle, or grow ambrosia deus (a mutation of ambrosia vulgaris)",
    "Stellibinin": "grow galaxythistle (seeds in botany's MegaSeed) and grind it, or a stellibinin bottle",
    "Frezon": "a gas: atmos mixes 1 tritium with 50 oxygen and some nitrogen at 73K or less and puts it "
              "in a gas condenser. Take the liquid with any empty container",
    "Healium": "a gas: atmos mixes 1 BZ with 11 frezon below 293K and puts it in a gas condenser. Take "
               "the liquid with any empty container",
    "Pluoxium": "a gas: atmos mixes 2 carbon dioxide with 1 oxygen below 273K, with tritium or radiation "
                "and puts it in a gas condenser. Take the liquid with any empty container",
    "Ulnitranium": "a gas: atmos mixes 2 nitrous oxide with 1 nitrogen below 273K, with tritium or radiation "
                   "and puts it in a gas condenser. Take the liquid with any empty container",
    "ZXA": "a gas: atmos mixes 1 BZ with 1 nitrous oxide and some water vapor below 313K and puts it "
           "in a gas condenser. Take the liquid with any empty container",
    "JuiceThatMakesYouWeh": "grind a lizard plushie, or find a weh bottle",
}

# The same for what no reaction worth using makes. Kept apart so that it does not change which recipe is picked.
FOUND = {
    "Amatoxin": "grow fly amanita (seeds in the exotic seeds crate, sometimes the botanist's locker) and grind it",
    "AmmoniaBlood": "draw it from a vox with a syringe",
    "Allicin": "grind garlic or onions (seeds in botany's MegaSeed)",
    "AvaliBlood": "draw it from an avali with a syringe",
    "Bananadine": "bake a banana peel in the microwave and grind it",
    "BloodChangeling": "draw it from a changeling with a syringe",
    "CopperBlood": "draw it from an arachnid, a spider or a crab with a syringe",
    "CycloriteBlood": "draw it from a cyclorite with a syringe",
    "InsectBlood": "draw it from a moth person, a mothroach or a cockroach with a syringe",
    "ResomiBlood": "draw it from a resomi with a syringe",
    "SulfurBlood": "draw it from a neo-vulpkanin with a syringe",
    "Vitamin": "grind tea leaves, carrots, cherries or most other produce",
    "XenoBlood": "draw it from a Xen'Kara with a syringe",
    "BlueFoamCauser": "put 5u of water in a blue slime extract from xenobiology",
    "OrangeSmokeCauser": "put 5u of water in an orange slime extract from xenobiology",
    "Butter": "grind butter from the kitchen's ChefVend",
    "CocoaPowder": "grow cocoa (seeds in botany's MegaSeed) and grind the beans",
    "Cornmeal": "the cornmeal bag from the kitchen's ChefVend, or grind corn",
    "Egg": "crack eggs from the kitchen, or grow them (a mutation of eggplants)",
    "Flour": "the flour bag from the kitchen, or grind wheat",
    "FrostOil": "grow chilly peppers (a mutation of chili) and grind them",
    "Gold": "grind gold bars. Salvage and cargo have them",
    "Silver": "grind silver bars. Salvage and cargo have them",
    "Honk": "grind bananium",
    "JuiceBerry": "juice berries (seeds in botany's MegaSeed)",
    "JuiceThatMakesYouHew": "grind a drazil plushie, or find a hew bottle",
    "Milk": "the milk carton from the kitchen's ChefVend, or milk a cow",
    "MilkGoat": "milk a goat",
    "MilkSoy": "the soy milk carton from the kitchen's ChefVend, or grind soybeans",
    "MintExtract": "grow mint (seeds in botany's MegaSeed) and grind it",
    "Nutriment": "grind almost any food",
    "Sap": "draw it from a diona with a syringe",
    "THC": "grow cannabis (seeds in the exotic seeds crate) and grind the leaves",
}
WHERE = SOURCES | FOUND

# Harder to get than a few more reactions: only used when nothing else will do.
CONTRABAND = {"Vestine"}

# The "Antagonist's Cookbook" sheet by Huaqas. Each container is a list of (reagent, parts).
# Labels are kept short so the colour tag fits, with | where the sheet has a backslash, which the game swallows when the label is examined.
# Notes and overdose numbers follow the game's reagents where the sheet is out of date.
RAZORIUM = "Never with another brute medicine (General, Radiation, Bullet, Bruizine, Lacerinol): Razorium."
KITS = [
    {"name": "Bullet Mix", "label": "Bullet Mix | Bleed, Puncture | OD15",
     "containers": [[("Puncturase", 140), ("TranexamicAcid", 60)]], "note": RAZORIUM},
    {"name": "Burn Mix", "label": "Burn Mix | Burns, Cold, Shock | OD15",
     "containers": [[("Dermaline", 120), ("Pyrazine", 80)]], "note": "Pyrazine metabolises slowly."},
    {"name": "Blood Mix", "label": "Blood Mix | Blood, Airloss | SAFE",
     "containers": [[("Saline", 125), ("DexalinPlus", 45), ("TranexamicAcid", 30)]],
     "note": "Overdoses past 100u. Hurts Avali and Resomi."},
    {"name": "General Mix", "label": "General Mix | Brute, Burn | OD45",
     "containers": [[("Tricordrazine", 135), ("Bicaridine", 65)]], "note": RAZORIUM},
    {"name": "Radiation Mix", "label": "Radiation Mix | Rads, adds Blunt | OD50",
     "containers": [[("Hyronalin", 120), ("Arithrazine", 60), ("Bicaridine", 20)]],
     "note": "Arithrazine bruises: heal it afterwards. " + RAZORIUM},
    {"name": "Poison medicine", "label": "dip | POISON | 5u = 30psn | SAFE",
     "containers": [[("Diphenhydramine", 100)]], "note": ""},
    {"name": "Bruizine shaker", "label": "Bruizine", "containers": [[("Bruizine", 90), ("Saline", 10)]],
     "note": "Overdoses at 11u. A shaker holds 90u. " + RAZORIUM},
    {"name": "Lacerinol beaker", "label": "Lacerinol", "containers": [[("Lacerinol", 30)]],
     "note": "Overdoses at 12u. " + RAZORIUM},
    {"name": "Lube grenade", "label": "Lube grenade",
     "containers": [[("SpaceLube", 60), ("Fluorosurfactant", 40)], [("SpaceLube", 60), ("Water", 40)]],
     "note": "Both beakers go in a chemical payload (jugs do not fit): they foam when it goes off."},
    {"name": "Poison grenade", "label": "Poison grenade",
     "containers": [[("SpaceLube", 10), ("HeartbreakerToxin", 40), ("Fluorosurfactant", 50)],
                    [("SpaceLube", 10), ("UnstableMutagen", 40), ("Water", 50)]],
     "note": "The sheet leaves the two poisons open. These two are an example: swap as you like."},
    {"name": "Round removal grenade", "label": "RR grenade",
     "containers": [[("UnstableMutagen", 40), ("Inaprovaline", 10), ("Fluorosurfactant", 50)],
                    [("Benzene", 30), ("Inaprovaline", 20), ("Water", 50)]],
     "note": "Admins may act if the collateral damage goes too far (the sheet's own warning)."},
    {"name": "Smoke grenade", "label": "Smoke grenade",
     "containers": [[("Potassium", 20), ("Phosphorus", 20)], [("Sugar", 20)]],
     "note": "Both go in a chemical payload."},
    {"name": "Explosive mix", "label": "Explosive mix",
     "containers": [[("Chlorine", 20), ("Fluorine", 60), ("Potassium", 16), ("SpaceCleaner", 4)]],
     "note": "Keep it between 360K and 365K: it explodes at 370K. Only the chlorine and fluorine react; "
             "the sheet's potassium and space cleaner do nothing for it."},
    {"name": "Gunpowder", "label": "Gunpowder",
     "containers": [[("Sulfur", 40), ("Charcoal", 40), ("Potassium", 120)]],
     "note": "Nothing happens until it is heated to 374K. Every 10u makes 1 gunpowder; 5 per pipe bomb."},
    {"name": "Portable plasma fire", "label": "Plasma fire",
     "containers": [[("SulfuricAcid", 50), ("Phosphorus", 50), ("Fluorosurfactant", 50)],
                    [("Plasma", 50)], [("Water", 50)]],
     "note": "Fire suit and internals. Container 1 is a bucket: add the plasma (makes Phlogiston and gas), "
             "then the water (foams it)."},
]


def _cost(solver: Solver, reagent: str, seen: frozenset = frozenset()) -> tuple[float, dict | None]:
    """Cheapest way to get a reagent: (effort, reaction), no reaction meaning dispense it or fetch it."""
    if reagent in solver.base:
        return 0, None
    if reagent in SOURCES:
        return 50 if reagent in CONTRABAND else 1, None
    if reagent in seen or len(seen) > 6:
        return math.inf, None
    if not seen and reagent in solver.best:
        return solver.best[reagent]
    _, by_prod = solver._get_product_indices()
    best: tuple[float, dict | None] = (math.inf, None)
    next_seen = seen | {reagent}
    for r in by_prod.get(reagent, ()):
        effort = 1 + sum(_cost(solver, k, next_seen)[0] for k in (*r["need"], *r["catalysts"]))
        if effort < best[0]:
            best = effort, r
    if best[1] is None:
        best = 100, None  # Not made by chemistry: an ingredient to find.
    if not seen:
        solver.best[reagent] = best
    return best


def recipes(solver: Solver, target: str) -> list[dict]:
    """Every reaction worth using to make a reagent, the one the guides pick first.

    Left out: those that give mostly something else, and those that need the reagent to begin with.
    """
    picked = _cost(solver, target)[1]
    if not picked:
        return []
    _, by_prod = solver._get_product_indices()
    others = [r for r in by_prod[target] if r["id"] != picked["id"]
              and r["products"][target] * 3 >= sum(r["products"].values())
              and not any(target in _tree(solver, k)[0] for k in (*r["need"], *r["catalysts"]))]
    return [picked, *others]


def _tree(solver: Solver, target: str, reaction: dict | None = None) -> tuple[list[str], dict[str, dict | None]]:
    """Reagents the target needs, each after its own ingredients, with the chosen reaction.

    `reaction` makes the target another way than the cheapest.
    """
    order: list[str] = []
    chosen: dict[str, dict | None] = {}

    def visit(reagent: str, path: frozenset) -> None:
        if reagent in chosen:
            return
        r = None if reagent in path else reaction if reaction and not path else _cost(solver, reagent)[1]
        if r:
            for k in (*r["need"], *r["catalysts"]):
                visit(k, path | {reagent})
        chosen[reagent] = r
        order.append(reagent)

    visit(target, frozenset())
    return order, chosen


def _amounts(order: list[str], chosen: dict, parts: list[tuple[str, Fraction]]) -> dict[str, Fraction]:
    """How much of every reagent in the tree makes the wanted parts."""
    total = {name: Fraction(0) for name in order}
    for name, amount in parts:
        total[name] += amount
    for name in reversed(order):
        r = chosen[name]
        if r and total[name]:
            units = total[name] / r["products"][name]
            for k, v in r["need"].items():
                total[k] += v * units
            for k, v in r["catalysts"].items():
                total[k] = max(total[k], v)
    return total


def _fill_order(solver: Solver, step: dict) -> list[tuple[str, int]] | None:
    """An order in which the dispenser can put a step's ingredients in one beaker without trouble."""
    inputs = step["inputs"]
    if len(inputs) > 5 or any(k not in solver.base or a.denominator != 1 for k, a in inputs):
        return None
    heated = step["min_temp"] > ROOM_TEMP
    wanted = {k for k, _ in inputs} if heated else set(step["products"])
    for order in _press_orders([(k, int(a)) for k, a in inputs]):
        pressed_100 = [(k, b * 100) for k, amt in order for b in _clicks_tuple(amt)]
        # Press by press, as the dispenser adds them: a block can react differently.
        beaker, _, hazard = solver._simulate_fast(pressed_100, stop_on_hazard=True)
        # A heated step must sit untouched until the heater; any other must turn into its products by itself.
        if not hazard and set(beaker) == wanted:
            return order
    return None


def _press_orders(amounts: list[tuple[str, int]]):
    """Every order of the ingredients, each whole at once, then cut into equal rounds: a whole block of one
    ingredient can react with what the earlier ones already made."""
    common = math.gcd(*(a for _, a in amounts))
    for rounds in (n for n in range(1, common + 1) if common % n == 0):
        for order in itertools.permutations((k, a // rounds) for k, a in amounts):
            yield list(order) * rounds


def _add_on(solver: Solver, step: dict, catalysts: dict) -> dict | None:
    """The dispenser's share of a step that also needs things it does not have.

    Returns {"adds": presses it can make, "others": what else the step takes, "first": whether those
    go into the beaker before the presses}, only if that order leaves the beaker as the step wants it.
    """
    ours = [(k, a) for k, a in step["inputs"] if k in solver.base and a.denominator == 1]
    others = [(k, a) for k, a in step["inputs"] if (k, a) not in ours]
    others += [(k, a) for k, a in catalysts.items() if k not in dict(step["inputs"])]
    if not ours or len(ours) > 5:
        return None
    waits = step["mixer"] or step["min_temp"] > ROOM_TEMP
    cat_set = set(catalysts)
    wanted = ({k for k, _ in [*ours, *others]} if waits else set(step["products"]) | cat_set) - cat_set
    int_ours = [(k, int(a)) for k, a in ours]
    fast_others = [(k, a.numerator * (100 // a.denominator)) for k, a in others] if all(
        100 % a.denominator == 0 for _, a in others
    ) else None
    # A step with side effects goes off when the last thing lands: that must be by hand, not mid-clicking.
    goes_off = bool(step["effects"])
    for first in (False,) if goes_off or not others else (True, False):
        for order in _press_orders(int_ours):
            if goes_off and others:
                pressed_100 = [(k, b * 100) for k, amt in order for b in _clicks_tuple(amt)]
                beaker, _, hazard = solver._simulate_fast(pressed_100, stop_on_hazard=True)
                if not hazard and set(beaker) == {k for k, _ in order}:
                    return {"adds": order, "others": others, "first": False}
                continue
            if fast_others is not None:
                pressed_100 = [(k, b * 100) for k, amt in order for b in _clicks_tuple(amt)]
                seq = fast_others + pressed_100 if first else pressed_100 + fast_others
                beaker, _, hazard = solver._simulate_fast(seq, stop_on_hazard=True)
            else:
                adds = list(order)
                pressed = [(k, Fraction(b)) for k, b in presses(adds)]
                beaker, _, hazard = solver.simulate(others + pressed if first else pressed + others)
            if not hazard and set(beaker) - cat_set == wanted:
                return {"adds": order, "others": others, "first": first}
    return None


def ratios(solver: Solver, target: str, reaction: dict) -> list[dict]:
    """The steps to make a reagent, or to run a reaction that makes none, each in the smallest whole parts."""
    if target:
        order, chosen = _tree(solver, target, reaction)
    else:
        order, chosen = [], {}
        for name in (*reaction["need"], *reaction["catalysts"]):
            part_order, part_chosen = _tree(solver, name)
            order += [n for n in part_order if n not in chosen]
            chosen = {**part_chosen, **chosen}
        order.append("")
        chosen[""] = reaction
    steps = []
    for name in order:
        if not (r := chosen[name]):
            continue
        made = r["products"].get(name, Fraction(0))
        whole = _whole_batch([*r["need"].values(), *([made] if made else [])])
        step = {"product": name or max(r["need"], key=r["need"].get), "amount": made * whole,
                "inputs": [(k, v * whole) for k, v in r["need"].items()], "catalysts": list(r["catalysts"]),
                "min_temp": r["min_temp"], "max_temp": r["max_temp"], "mixer": r["mixer"], "effects": r["effects"]}
        step["notes"] = _notes(solver, step)
        steps.append(step)
    return steps


def at_least(solver: Solver, target: str, amount: int, capacity: int, reaction: dict | None = None) -> tuple[dict, int] | None:
    """Like guide(), for the smallest batch that makes `amount` or more: (guide, times to make it).

    More than once only where a container of `capacity` cannot hold one of the steps.
    """
    for times in range(1, 100):
        each = -(-amount // times)
        for most in range(each, each * 2 + 1):
            made = guide(solver, [(target, 1)], capacity, reaction, most)
            if made["size"] >= each:
                return made, times
            if most > each and made["size"] <= 0:
                break
    return None


def guide(solver: Solver, parts: list[tuple[str, int]], capacity: int, reaction: dict | None = None,
          most: int | None = None) -> dict:
    """Steps to make `parts` (ratios) as large as a container of `capacity` allows, and no more than `most`.

    `reaction` makes a single part another way than the cheapest.
    Returns {"size": total of the parts, "raw": [(reagent, amount)], "steps": [...], "parts": [...]}.
    """
    order, chosen, seen = [], {}, set()
    for name, _ in parts:
        part_order, part_chosen = _tree(solver, name, reaction)
        order += [n for n in part_order if n not in seen]
        seen.update(part_order)
        chosen = {**part_chosen, **chosen}
    whole = sum(a for _, a in parts)
    unit = _amounts(order, chosen, [(n, Fraction(a, whole)) for n, a in parts])

    # Each beaker must hold what goes in, what comes out (some reactions grow) and its catalysts.
    limit = Fraction(capacity if most is None else min(most, capacity))
    for n, r in chosen.items():
        if r and unit[n]:
            per_unit = max(sum(r["need"].values()), sum(r["products"].values())) * unit[n] / r["products"][n]
            limit = min(limit, (capacity - sum(r["catalysts"].values())) / per_unit)
    size, total, steps = _best_size(solver, order, chosen, unit, limit, capacity)
    return {"size": size, "steps": steps, "raw": [(n, total[n]) for n in order if not chosen[n]],
            "parts": [(n, size * a / whole) for n, a in parts]}


def craft(solver: Solver, reaction: str, capacity: int, least: int = 0) -> dict | None:
    """Like guide(), for a reaction that does something in the world: the last step is the reaction itself.

    Whole batches of it only, since the game leaves a part batch alone. None if one does not fit.
    With `least`, the fewest batches that mix that much or more.
    """
    r = next(x for x in solver.reactions if x["id"] == reaction)
    order, chosen, seen = [], {}, set()
    for name in (*r["need"], *r["catalysts"]):
        part_order, part_chosen = _tree(solver, name)
        order += [n for n in part_order if n not in seen]
        seen.update(part_order)
        chosen = {**part_chosen, **chosen}

    def final(times: int) -> list[tuple[str, Fraction]]:
        return [*((k, v * times) for k, v in r["need"].items()), *r["catalysts"].items()]

    def amounts(times: int) -> dict:
        """Like _amounts, but each ingredient in whole reactions: better some left over than half a unit."""
        total = {name: Fraction(0) for name in order}
        for name, amount in final(times):
            total[name] += amount
        for name in reversed(order):
            if (c := chosen[name]) and total[name]:
                units = math.ceil(total[name] / c["products"][name])
                total[name] = units * c["products"][name]
                for k, v in c["need"].items():
                    total[k] += v * units
                for k, v in c["catalysts"].items():
                    total[k] = max(total[k], v)
        return total

    def fits(total: dict) -> bool:
        return all(max(sum(c["need"].values()), sum(c["products"].values())) * total[n] / c["products"][n]
                   + sum(c["catalysts"].values()) <= capacity for n, c in chosen.items() if c)

    used, kept = sum(r["need"].values()), sum(r["catalysts"].values())
    fewest = max(1, math.ceil((least - kept) / used))
    for times in (fewest,) if least else range(math.floor(capacity / (used + kept)), 0, -1):
        total = amounts(times)
        if fits(total):
            break
    else:
        return None
    steps = _steps(solver, order, chosen, total, Fraction(1))
    inputs = final(times)
    last = {"product": max(inputs, key=lambda part: part[1])[0], "amount": sum(a for _, a in inputs),
            "inputs": inputs, "catalysts": [], "products": list(r["products"]), "min_temp": r["min_temp"],
            "max_temp": r["max_temp"], "mixer": r["mixer"], "effects": r["effects"], "batches": times}
    last["fill"] = None if last["mixer"] else _fill_order(solver, last)
    last["add"] = None if last["fill"] else _add_on(solver, last, r["catalysts"])
    last["notes"] = _notes(solver, last)
    return {"size": last["amount"], "steps": [*steps, last], "raw": [(n, total[n]) for n in order if not chosen[n]]}


def _whole_batch(amounts: list[Fraction]) -> Fraction:
    """The smallest multiplier that makes every amount a whole number."""
    return Fraction(math.lcm(*(a.denominator for a in amounts)), math.gcd(*(a.numerator for a in amounts)))


def _with_leftovers(solver: Solver, order: list[str], chosen: dict, limit: Fraction, capacity: int,
                    share: Fraction = Fraction(3, 4)) -> dict | None:
    """Amounts for the last reagent of the order where every step is rounded up to something that can be measured.

    Steps made only at the dispenser go in fives and the others in whole units. None if no batch fits.
    """
    def batch(name: str, pace: int) -> Fraction:
        """The smallest amount of a reagent whose ingredients are all multiples of the pace."""
        r = chosen[name]
        return _whole_batch([*(v / pace for v in r["need"].values()), r["products"][name]]) * r["products"][name]

    target = order[-1]
    for pace in (5, 1):
        last = batch(target, pace)
        for count in range(math.floor(limit / last), 0, -1):
            if count * last < limit * share:
                break
            total = {name: Fraction(0) for name in order}
            total[target] = count * last
            for name in reversed(order):
                if not (r := chosen[name]) or not total[name]:
                    continue
                if name != target:
                    least = batch(name, 5 if all(k in solver.base for k in r["need"]) else 1)
                    total[name] = math.ceil(total[name] / least) * least
                units = total[name] / r["products"][name]
                if (max(sum(r["need"].values()), sum(r["products"].values())) * units
                        + sum(r["catalysts"].values()) > capacity):
                    break
                for k, v in r["need"].items():
                    total[k] += v * units
                for k, v in r["catalysts"].items():
                    total[k] = max(total[k], v)
            else:
                return total
    return None


def _best_size(solver: Solver, order: list[str], chosen: dict, unit: dict, limit: Fraction,
               capacity: int) -> tuple[Fraction, dict, list]:
    """A batch near the limit with the most Fill buttons, then the roundest amounts, then the largest.

    Returns (size, amount of every reagent, steps).
    """
    def scaled(size: Fraction) -> dict:
        return {n: a * size for n, a in unit.items()}

    every = [unit[n] for n in order if unit[n]]
    pressed = [unit[n] for n in order if n in solver.base and unit[n]] or [Fraction(1)]
    # Fives are easier to dispense and to remember, but not worth more than a quarter of the container.
    fives = [b for b in (_whole_batch([a / 5 for a in every]), _whole_batch([*every, *(a / 5 for a in pressed)]))
             if limit // b * b >= limit * 3 / 4]
    exact = _whole_batch(every)
    if limit // exact * exact < limit * 3 / 4 and (total := _with_leftovers(solver, order, chosen, limit, capacity)):
        return total[order[-1]], total, _steps(solver, order, chosen, total, Fraction(1))
    # Whole units everywhere if such a batch fits, else whole dispenser presses, else the exact fraction.
    whole = [b for b in (exact, _whole_batch(pressed)) if b <= limit][:1]
    if not whole:
        if total := _with_leftovers(solver, order, chosen, limit, capacity, Fraction(0)):
            return total[order[-1]], total, _steps(solver, order, chosen, total, Fraction(1))
        size = Fraction(math.floor(limit * 100), 100)
        return size, scaled(size), _steps(solver, order, chosen, unit, size)
    max_fills = sum(
        1 for name in order
        if (r := chosen[name]) and not r["mixer"] and not r["catalysts"]
        and len(r["need"]) <= 5 and all(k in solver.base for k in r["need"])
    )
    best: tuple[int, Fraction, list] | None = None
    for batch in (*fives, *whole):
        top = math.floor(limit / batch)
        # Some press sequences react wrongly halfway: a slightly smaller batch often avoids it.
        for count in range(top, max(0, top - 6), -1):
            if best and count * batch < limit * 3 / 4:
                break
            steps = _steps(solver, order, chosen, unit, count * batch, finalize=False)
            fills = sum(bool(s["fill"]) for s in steps)
            if not best or fills > best[0]:
                best = fills, count * batch, steps
            if fills == max_fills:
                return best[1], scaled(best[1]), _finalize_steps(solver, chosen, best[2])
    # Some amounts cannot be dispensed cleanly: rounding steps up, with some left over, may give more buttons.
    if total := _with_leftovers(solver, order, chosen, limit, capacity):
        steps = _steps(solver, order, chosen, total, Fraction(1))
        if sum(bool(s["fill"]) for s in steps) > best[0]:
            return total[order[-1]], total, steps
    return best[1], scaled(best[1]), _finalize_steps(solver, chosen, best[2])


def _finalize_steps(solver: Solver, chosen: dict, steps: list[dict]) -> list[dict]:
    for step in steps:
        r = chosen[step["product"]]
        step["add"] = None if step["fill"] else _add_on(solver, step, r["catalysts"])
        step["notes"] = _notes(solver, step)
    return steps


def _steps(solver: Solver, order: list[str], chosen: dict, unit: dict, size: Fraction, *,
           finalize: bool = True) -> list[dict]:
    total = {n: a * size for n, a in unit.items()}
    steps = []
    for name in order:
        r = chosen[name]
        if not r:
            continue
        units = total[name] / r["products"][name]
        step = {"product": name, "amount": total[name], "inputs": [(k, v * units) for k, v in r["need"].items()],
                "catalysts": list(r["catalysts"]), "products": list(r["products"]), "min_temp": r["min_temp"],
                "max_temp": r["max_temp"], "mixer": r["mixer"], "effects": r["effects"]}
        step["fill"] = None if step["mixer"] or step["catalysts"] else _fill_order(solver, step)
        if finalize:
            step["add"] = None if step["fill"] else _add_on(solver, step, r["catalysts"])
            step["notes"] = _notes(solver, step)
        steps.append(step)
    return steps


def _notes(solver: Solver, step: dict) -> list[str]:
    """What the player must do or watch out for in a step, besides putting the ingredients in."""
    notes = [f"needs some {solver.names.get(c, c)} in the beaker (not used up)" for c in step["catalysts"]]
    if step["min_temp"] > ROOM_TEMP:
        notes.append(f"Heat to {step['min_temp']:g}K or more")
    if step["max_temp"] < math.inf:
        notes.append(f"Stay at {step['max_temp']:g}K or less")
    if step["min_temp"] > ROOM_TEMP:
        # A hotter reaction of one of the ingredients alone would eat it first.
        for other in solver.reactions:
            if len(other["need"]) == 1 and other["min_temp"] > step["min_temp"] and not other["mixer"]:
                (reagent,) = other["need"]
                if reagent in dict(step["inputs"]) and other["products"]:
                    became = next(iter(other["products"]))
                    notes.append(f"Keep it under {other['min_temp']:g}K, or the {solver.names.get(reagent, reagent)} "
                                 f"turns into {solver.names.get(became, became)}")
    if step["mixer"]:
        notes.append(f"Needs: {', '.join(step['mixer']).lower()}")
    if "Centrifuge" in step["mixer"]:
        notes.append("The centrifuge only takes vials (30u): run it in batches, and it can give more than goes in")
    if set(step["effects"]) & {"Explosion", "AreaReactionEffect", "CreateGas", "Emp", "Flash"}:
        notes.append("This reaction has side effects (gas, foam, fire or a bang): stand clear")
    elif step["effects"]:
        notes.append("This reaction also drops an item")
    return notes


def coloured_label(words: str, rgb: tuple[int, int, int], limit: int = 50) -> str:
    """The label with the game's colour tag, which counts towards the hand labeler's limit.

    What does not fit goes in this order: the closing tag (the colour then runs to the end of the
    name), the spaces around |, the middle parts, and only then the end of the text.
    """
    tag = "[color=#" + "".join(f"{round(c / 17):x}" for c in rgb) + "]"
    parts = [part.strip() for part in words.split("|")]
    tries = [words + "[/color]", words, "|".join(parts)]
    if len(parts) > 2:
        tries.append("|".join((parts[0], parts[-1])))
    return next((tag + text for text in tries if len(tag + text) <= limit), (tag + tries[-1])[:limit])


def kit_box(box: list[tuple[str, int]], capacity: int) -> list[tuple[str, Fraction]]:
    """One container of a mix at its ratio: the most that fits in whole units, or fractions if none does."""
    common = math.gcd(*(a for _, a in box))
    batch = sum(a for _, a in box) // common
    times = capacity // batch or Fraction(capacity, batch)
    return [(reagent, Fraction(a, common) * times) for reagent, a in box]


def entries(solver: Solver, automatic: list[str]) -> list[str]:
    """Every chemical the guides cover: made by a reaction, not food or drink, not filled automatically."""
    made = {p for r in solver.reactions for p in r["products"]} - solver.base - set(automatic)
    keep = ("Medicine", "Toxins", "Narcotics", "Botanical", "Elements", "Biological", "Special")
    files = ("chemicals.yml", "cleaning.yml", "pyrotechnic.yml", "gases.yml")
    used = {name for kit in KITS for box in kit["containers"] for name, _ in box}
    wanted = {p for p in made if solver.groups.get(p, ("", ""))[0] in keep or solver.groups.get(p, ("", ""))[1] in files}
    return sorted((wanted | (used & made) | ({"TableSalt", "Oil"} & made)) - set(SOURCES))
