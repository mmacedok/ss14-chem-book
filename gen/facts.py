"""What each chemical does to a body and how much the dispenser holds, read from the game's files."""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from pathlib import Path

from chem import RESOURCES, _load, _load_game_cache, _prototypes, _walk_files

WORDS = {"Blunt": "blunt", "Slash": "cuts", "Piercing": "piercing", "Heat": "heat", "Shock": "shock",
         "Cold": "cold", "Caustic": "caustic", "Asphyxiation": "suffocation", "Bloodloss": "blood loss",
         "Poison": "poison", "Radiation": "radiation", "Cellular": "cell damage", "Brute": "brute", "Burn": "burns",
         "Airloss": "airloss", "Toxin": "toxin", "Bleed": "bleeding", "Blood": "low blood"}
# Damage types that together are what players call by one name.
FAMILIES = {"Brute": {"Blunt", "Slash", "Piercing"}, "Burn": {"Heat", "Shock", "Cold"}}
SECTIONS = {"Medicine": "Medicine", "Narcotics": "Drugs", "Toxins": "Poisons and acids", "Botanical": "For plants"}
OTHER_SECTION = "Other chemicals"

_RE_DESC = re.compile(r"^(reagent-desc-[\w-]+)[ \t]*=[ \t]*(.+)$", re.M)


@dataclass(slots=True)
class Fact:
    description: str = ""
    heals: list[str] = field(default_factory=list)
    harms: list[str] = field(default_factory=list)
    cold: bool = False  # Heals only a chilled body.
    overdose: float | None = None

    @property
    def short(self) -> str:
        if self.heals:
            return ("Heals " + ", ".join(self.heals[:2]) + ("..." if len(self.heals) > 2 else "")
                    + (" if chilled" if self.cold else ""))
        return "Hurts: " + ", ".join(self.harms[:2]) if self.harms else self.description

    @property
    def good(self) -> str:
        chilled = " (only in a chilled body)" if self.cold else ""
        return "Heals " + ", ".join(self.heals) + chilled + "." if self.heals else ""

    @property
    def bad(self) -> str:
        return ("Side effect: " if self.heals else "Hurts: ") + ", ".join(self.harms) + "." if self.harms else ""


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
        for effect in metabolism.get("effects") or []:
            damage = _damage(effect)
            conditions = effect.get("conditions") or []
            own = [c for c in conditions if c.get("reagent") == raw["id"]]
            if any("min" in c for c in own):
                if any(v > 0 for v in damage.values()):
                    least = min(float(c["min"]) for c in own if "min" in c)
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
