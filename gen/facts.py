"""What each chemical does to a body and how much the dispenser holds, read from the game's files."""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from pathlib import Path

from chem import RESOURCES, _load, _load_game_cache, _prototypes, _walk_files

WORDS = {"Blunt": "blunt", "Slash": "cuts", "Piercing": "piercing", "Heat": "heat", "Shock": "shock",
         "Cold": "cold", "Caustic": "caustic", "Asphyxiation": "suffocation", "Bloodloss": "blood loss",
         "Poison": "poison", "Radiation": "radiation", "Cellular": "cell damage", "Genetic": "cell damage", "Brute": "brute", "Burn": "burns",
         "Airloss": "airloss", "Toxin": "toxin", "Bleed": "bleeding", "Blood": "low blood"}
# Damage types that together are what players call by one name.
FAMILIES = {"Brute": {"Blunt", "Slash", "Piercing"}, "Burn": {"Heat", "Shock", "Cold"}}
SECTIONS = {"Medicine": "Medicine", "Narcotics": "Drugs", "Toxins": "Poisons and acids", "Botanical": "For plants"}
OTHER_SECTION = "Other chemicals"

RATE = 0.5  # Units the body uses up each second, unless the reagent says otherwise.
STATES = {"Alive": "while not in crit", "SoftCritical": "in soft crit", "Critical": "in crit", "Dead": "on the dead"}
IGNORED = {"TagCondition", "HasComponentsCondition", "MetabolizerTypeCondition"}  # Exceptions for a few creatures.
STAGES = {"Bloodstream": "", "Digestion": "if swallowed", "Metabolites": "as it breaks down"}

_RE_DESC = re.compile(r"^(reagent-desc-[\w-]+)[ \t]*=[ \t]*(.+)$", re.M)


@dataclass(slots=True)
class Fact:
    description: str = ""
    heals: list[str] = field(default_factory=list)
    harms: list[str] = field(default_factory=list)
    cold: bool = False  # Heals only a chilled body.
    overdose: float | None = None
    # What 1u does: {"h": when, "k": "good" or "warn", "rows": [[damage, amount]]}.
    doses: list[dict] = field(default_factory=list)
    lasts: float = 0  # Seconds that 1u takes to be used up.

    @property
    def short(self) -> str:
        if self.heals:
            best = next(d for d in self.doses if d["k"] == "good")
            shown = []
            for words, amount in best["rows"][:2]:
                kinds = words[:1].lower() + words[1:]
                shown.append(f"{amount.removesuffix(' each')} {kinds.removesuffix(' (worst first)').replace(', ', '/')}")
            return ("Heals " + ", ".join(shown) + ("..." if len(best["rows"]) > 2 else "")
                    + " per u" + (" if chilled" if self.cold else ""))
        return "Hurts: " + ", ".join(self.harms[:2]) if self.harms else self.description

    @property
    def good(self) -> str:
        chilled = " (only in a chilled body)" if self.cold else ""
        return "Heals " + ", ".join(self.heals) + chilled + "." if self.heals else ""

    @property
    def bad(self) -> str:
        return ("Side effect: " if self.heals else "Hurts: ") + ", ".join(self.harms) + "." if self.harms else ""


def _number(amount: float) -> str:
    return f"{round(amount, 2):g}"


def _when(conditions: list[dict], reagent: str) -> str | None:
    """The conditions of an effect in words, or None if it is not the general case."""
    found = []
    for c in conditions:
        kind = c.get("!type", "")
        if c.get("reagent") == reagent:
            least, most = float(c.get("min", 0)), c.get("max")
            if least and most is not None:
                found.append(f"from {least:g}u to {float(most):g}u in the body")
            elif most is not None:
                found.append(f"up to {float(most):g}u in the body")
            elif least:
                found.append(f"from {least:g}u in the body")
        elif c.get("reagent") or kind in IGNORED:
            # A rule for one species, or that needs another chemical.
            if not c.get("inverted"):
                return None
        elif kind == "MobStateCondition":
            found.append(STATES[c["mobstate"]])
        elif kind == "TemperatureCondition":
            found.append(f"in a body under {float(c['max']):g}K" if "max" in c else f"in a body over {float(c['min']):g}K")
        elif kind == "HungerCondition":
            found.append("when hungry")
        else:
            raise ValueError(f"{reagent}: a condition with no words, {kind}")
    return ", ".join(found)


def _doses(raw: dict) -> tuple[list[dict], float]:
    """What 1u does to a body, by when it does it, and how long it lasts."""
    groups: dict[tuple[str, str], dict[tuple[str, str], float]] = {}  # By when and by title.
    lasts = 0.0
    for stage, metabolism in (raw.get("metabolisms") or {}).items():
        if stage == "Respiration":
            continue  # Gas in the air, not a dose.
        rate = float(metabolism.get("metabolismRate", RATE))
        if stage == "Bloodstream" or not lasts:
            lasts = 1 / rate
        for effect in metabolism.get("effects") or []:
            kind = effect.get("!type")
            damage = effect.get("damage")
            share = float(effect.get("probability", 1)) / rate
            rows: list[tuple[str, str, float]] = []  # Words, note, damage: negative heals.
            if kind == "ModifyBleed":
                rows.append(("bleeding", "", float(effect.get("amount", -1))))
            elif kind == "ModifyBloodLevel":
                rows.append(("low blood", "", -float(effect.get("amount", 1))))
            elif kind in ("EvenHealthChange", "DistributedHealthChange"):
                rows += [(WORDS[k], "", float(v)) for k, v in damage.items()]
            elif kind == "HealthChange":
                rows += [(WORDS[k], "", float(v)) for k, v in (damage.get("types") or {}).items()]
                rows += [(WORDS[k], "split evenly" if k != "Genetic" else "", float(v))
                         for k, v in (damage.get("groups") or {}).items()]
                if mix := damage.get("mixmax"):
                    kinds = [WORDS[k] for k in (*(mix.get("groups") or []), *(mix.get("types") or []))]
                    rows.append((", ".join(kinds), "worst first", float(mix["value"])))
            if not rows or (when := _when(effect.get("conditions") or [], raw["id"])) is None:
                continue
            when = ", ".join(w for w in (STAGES[stage], when) if w)
            for words, note, amount in rows:
                if amount:
                    group = groups.setdefault((when, "Heals" if amount < 0 else "Hurts"), {})
                    group[words, note] = group.get((words, note), 0) + abs(amount) * share
    # The same effect in several states, or both swallowed and injected, is one line to the reader.
    for one, other, both in ((STATES["SoftCritical"], STATES["Critical"], STATES["Critical"]),
                             (STATES["Alive"], STATES["Critical"], ""), (STAGES["Digestion"], "", "")):
        for (when, title), rows in list(groups.items()):
            parts = when.split(", ")
            if one not in parts:
                continue
            twin = ", ".join(w for w in (other if w == one else w for w in parts) if w)
            if groups.get((twin, title)) == rows:
                del groups[when, title], groups[twin, title]
                groups[", ".join(w for w in (both if w == one else w for w in parts) if w), title] = rows
    doses = []
    for (when, title), rows in sorted(groups.items(), key=lambda g: (g[0][0] != "", g[0][1] != "Heals")):
        # Single types with the same amount share a row, as every one of them gets it.
        alike: dict[tuple[str, str], list[str]] = {}
        for (words, note), amount in sorted(rows.items(), key=lambda r: -r[1]):
            alike.setdefault((_number(amount), note), []).append(words)
        doses.append({"h": f"{title} {when}".strip(), "k": "good" if title == "Heals" else "warn", "rows": [
            [", ".join(words)[:1].upper() + ", ".join(words)[1:] + (f" ({note})" if note else ""),
             amount + (" shared" if note == "worst first" else " each" if len(words) > 1 else "")]
            for (amount, note), words in alike.items() if amount != "0"]})
    return [d for d in doses if d["rows"]], lasts


def _damage(effect: dict) -> dict[str, float]:
    """Damage per type or group of an effect on the body; negative heals."""
    if effect.get("!type") == "ModifyBleed":
        return {"Bleed": float(effect.get("amount", -1))}
    if effect.get("!type") == "ModifyBloodLevel":
        return {"Blood": -float(effect.get("amount", 1))}
    damage = effect.get("damage")
    if not isinstance(damage, dict):
        return {}
    flat = {**(damage.get("types") or {}), **(damage.get("groups") or {})} or damage
    if mix := damage.get("mixmax"):
        flat = {k: v for k, v in flat.items() if k != "mixmax"}
        flat |= {k: mix["value"] for k in (*(mix.get("groups") or []), *(mix.get("types") or []))}
    flat = {k: float(v) for k, v in flat.items() if k in WORDS}
    for name, types in FAMILIES.items():
        if types <= flat.keys():
            flat[name] = min(flat.pop(k) for k in sorted(types))
    return flat


def _fact(raw: dict, description: str) -> Fact:
    fact = Fact(description)
    heals: dict[str, float] = {}
    harms: dict[str, float] = {}
    warm = False
    for name, metabolism in (raw.get("metabolisms") or {}).items():
        if name == "Respiration":
            continue  # Gas in the air, not a dose.
        rate = float(metabolism.get("metabolismRate", RATE))
        for effect in metabolism.get("effects") or []:
            damage = {k: v * float(effect.get("probability", 1)) / rate for k, v in _damage(effect).items()}
            conditions = effect.get("conditions") or []
            own = [c for c in conditions if c.get("reagent") == raw["id"]]
            if any(float(c.get("min", 0)) > 0 for c in own):
                if any(v > 0 for v in damage.values()):
                    least = min(float(c["min"]) for c in own if float(c.get("min", 0)) > 0)
                    fact.overdose = min(fact.overdose or least, least)
                continue
            # Rules for a single species, or that depend on another chemical, are not the general case.
            if any(c.get("type") and not c.get("inverted") or c.get("reagent") and c not in own for c in conditions):
                continue
            chilled = any("Temperature" in c.get("!type", "") and "max" in c for c in conditions)
            for kind, amount in damage.items():
                if amount < 0:
                    heals[kind] = min(heals.get(kind, 0), amount)
                    warm = warm or not chilled
                elif amount > 0:
                    harms[kind] = max(harms.get(kind, 0), amount)
    fact.cold = bool(heals) and not warm
    fact.doses, fact.lasts = _doses(raw)
    fact.heals = [WORDS[k] for k in sorted(heals, key=heals.get)]
    fact.harms = [WORDS[k] for k in sorted(harms, key=harms.get, reverse=True) if k not in heals]
    return fact


def _build_data(resources: Path, *, strings: dict[str, str] | None = None,
                raw_reagents: list[tuple[Path, dict]] | None = None) -> dict:
    if strings is None:
        texts: dict[str, str] = {}
        for path in _walk_files(resources / "Locale/en-US", ".ftl"):
            texts.update(_RE_DESC.findall(path.read_text(encoding="utf-8-sig")))
    else:
        texts = strings
    root = resources / "Prototypes"
    source = _prototypes(root, "reagent") if raw_reagents is None else raw_reagents
    reagents = {raw["id"]: _fact(raw, texts.get(raw.get("desc", ""), "").strip()) for _, raw in source}
    # A press the machine cannot serve in full spoils the recipe, so its limits matter.
    jugs: dict[str, int] = {}
    for entity in _load(root / "Entities/Objects/Specific/Chemistry/chemical-containers.yml"):
        for comp in entity.get("components") or []:
            for held in (comp.get("solution") or {}).get("reagents") or [] if comp["type"] == "Solution" else []:
                if entity["id"] == "Jug" + held["ReagentId"]:
                    jugs[held["ReagentId"]] = held["Quantity"]
    dispenser = [c for e in _load(root / "Entities/Structures/Dispensers/chem.yml") for c in e["components"]]
    energy = next(c["generatableReagents"] for c in dispenser if c.get("generatableReagents"))
    cell = next(c["slots"]["cell_slot"]["startingItem"] for c in dispenser if "cell_slot" in (c.get("slots") or {}))
    charge = next(c["maxCharge"] for e in _load(root / "Entities/Objects/Power/powercells.yml")
                  if e["id"] == cell for c in e["components"] if c["type"] == "Battery")
    return {"reagents": reagents, "jugs": jugs, "energy": energy, "charge": charge}


class Facts:
    def __init__(self, resources: Path = RESOURCES, *, _data: dict | None = None) -> None:
        if _data is None:
            cached = _load_game_cache(resources)
            _data = cached["facts"] if cached and "facts" in cached else _build_data(resources)
        self.reagents: dict[str, Fact] = _data["reagents"]
        self.jugs: dict[str, int] = _data["jugs"]
        self.energy: dict[str, int] = _data["energy"]
        self.charge: int = _data["charge"]
