"""The machines that the RPLD doesn't make, the containers that go in them, and what the grinders take.

They are spread over the game's files, so this reads every entity with the loader the recipe book uses.
"""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parents[2] / "gen"))
from entities import Entities  # noqa: E402

# Id of each machine and the ring of the radial menu it is in
MACHINES = {
    "ChemDispenser": "Dispensers", "BoozeDispenser": "Dispensers", "SodaDispenser": "Dispensers", "CoffeeDispenser": "Dispensers",
    "ChemMaster": "ChemMasters", "ChemMaster1k": "ChemMasters", "KitchenReagentGrinder": "ChemMasters", "ReagentGrinderIndustrial": "ChemMasters",
    "ChemistryHotplate": "Processing", "MachineCentrifuge": "Processing", "MachineElectrolysisUnit": "Processing", "BaseGasCondenser": "Processing",
}
VESSELS = ("ChemistryEmptyVialSmall", "ChemistryEmptyVial", "Beaker", "LargeBeaker", "Jug", "BluespaceBeaker", "DrinkShaker",
           "ChemistryEmptyBottle01", "PillCanister", "PatchPack")
WANTED = ("PlumbingDevice", "PlumbingInlet", "PlumbingOutlet", "PlumbingConnectorAppearance", "DumpableSolution", "DrainableSolution",
          "ExaminableSolution", "ApcPowerReceiver", "Rotatable", "Transform", "Sprite", "ReagentDispenser", "ChemMaster", "ReagentGrinder",
          "MaterialReclaimer", "SolutionContainerMixer", "ReactionMixer", "SolutionHeater")
TEXT = ("chem-master-", "reagent-dispenser-", "reagent-grinder-", "solution-container-mixer-", "shakeable-", "spoon-", "pill-", "comp-solution-transfer-",
        "grinder-menu-")


def amounts(solution: dict | None) -> list[list]:
    """Reagents and units, in the order the game adds them up."""
    total: dict[str, float] = {}
    for entry in (solution or {}).get("reagents") or ():
        total[entry["ReagentId"]] = total.get(entry["ReagentId"], 0) + float(entry["Quantity"])
    return [[rid, units] for rid, units in total.items() if units > 0]


def solution_of(known: Entities, comps: dict, name: str) -> dict | None:
    """An entity's own solution, or the one of the solution entities inside it."""
    found = [comps.get("Solution")] + [known.parts(s).get("Solution") for s in (comps.get("SolutionManager") or {}).get("solutions") or ()]
    return next((s["solution"] for s in found if s and s.get("id", "solution") == name), None)


def plain(value):
    """Prototype data without the loader's own types."""
    if isinstance(value, dict):
        return {str(k): plain(v) for k, v in value.items()}
    if isinstance(value, list):
        return [plain(v) for v in value]
    return str(value) if isinstance(value, str) else value


def machine(known: Entities, eid: str) -> dict:
    comps = known.parts(eid)
    solutions = []
    if own := comps.get("Solution"):
        solutions.append({"id": own.get("id", "solution"), "maxVol": float(own["solution"]["maxVol"]),
                          "canReact": bool(own["solution"].get("canReact", True))})
    nodes = (comps.get("NodeContainer") or {}).get("nodes") or {}
    kept = {k: plain({f: v for f, v in comps[k].items() if f != "type"}) for k in WANTED if k in comps}
    slots = {name: (slot.get("whitelist") or {}) for name, slot in ((comps.get("ItemSlots") or {}).get("slots") or {}).items()}
    if "ReagentDispenser" in comps:
        slots["beakerSlot"] = comps["ReagentDispenser"]["beakerSlot"]["whitelist"]
        kept["ReagentDispenser"]["jugs"] = jugs(known, comps)
        kept["Charger"] = {"chargeRate": 5}
    if "ItemPlacer" in comps:
        slots["placed"] = comps["ItemPlacer"]["whitelist"]
    kept["Sprite"] = {"drawdepth": kept["Sprite"].get("drawdepth", "Objects")}
    kept["Slots"] = plain({name: take for name, take in slots.items() if name in ("beakerSlot", "outputSlot", "mixer", "placed")})
    return {
        "name": known.field(eid, "name"), "desc": known.field(eid, "description") or "",
        "nodes": [{"name": name, "dir": node["pipeDirection"], "layer": node.get("pipeLayer", "Primary")}
                  for name, node in nodes.items() if node["nodeGroupID"] == "Plumbing"],
        "solutions": solutions, "comps": {k: v for k, v in kept.items() if v or k not in ("Slots",)},
    }


def jugs(known: Entities, comps: dict) -> list[list]:
    """What a dispenser comes stocked with: reagent and units of each bottle in it."""
    found = []
    for child in comps["EntityTableContainerFill"]["containers"]["storagebase"]["children"]:
        contents = amounts(known.parts(child["id"])["Solution"]["solution"])
        if len(contents) != 1 or set(child) != {"id"}:
            raise ValueError(f"{child}: a dispenser's bottle with more than one reagent")
        found.append(contents[0])
    return found


def vessel(known: Entities, eid: str) -> dict:
    comps = known.parts(eid)
    sprite, looks = comps["Sprite"], comps.get("SolutionContainerVisuals") or {}
    out = {"id": eid, "name": known.field(eid, "name"), "sprite": sprite["sprite"],
           "empty": sprite["layers"][0]["state"] if sprite.get("layers") else sprite["state"],
           "tags": [str(t) for t in (comps.get("Tag") or {}).get("tags") or ()]}
    if "Storage" in comps:
        left, top, right, bottom = map(int, comps["Storage"]["grid"][0].split(","))
        return out | {"holds": (right - left + 1) * (bottom - top + 1)}
    own = comps["Solution"]
    move = comps["SolutionTransfer"]
    return out | {
        "units": float(own["solution"]["maxVol"]), "canReact": bool(own["solution"].get("canReact", True)), "solution": own["id"],
        "fits": "FitsInDispenser" in comps, "most": float(move.get("maxTransferAmount", 120)), "least": float(move.get("minTransferAmount", 5)),
        "shakes": "Shake" in ((comps.get("ReactionMixer") or {}).get("reactionTypes") or ()),
        "levels": int(looks.get("maxFillLevels", 0)) if looks.get("fillBaseName") else 0, "fill": looks.get("fillBaseName") or "",
    }


def grindable(known: Entities, names: dict) -> list[dict]:
    """The items of the book's grinder pages, so both say the same: what grinding and juicing each of them gives."""
    import json

    book = json.loads((Path(__file__).parents[2] / "docs/data/grinder.json").read_text(encoding="utf-8"))
    out, seen = [], set()
    for eid, row in book.items():
        if eid not in known.docs:
            continue
        comps = known.parts(eid)
        take = comps["Extractable"]
        grind = amounts(solution_of(known, comps, take.get("grindableSolutionName")))
        juice = amounts(take.get("juiceSolution"))
        if any(rid not in names for rid, _ in grind + juice):
            continue
        item = {"id": eid, "name": known.field(eid, "name"), "grind": grind, "juice": juice, "stack": "Stack" in comps}
        key = str({k: v for k, v in item.items() if k != "id"})
        if key not in seen:
            out.append(item)
        seen.add(key)
    return sorted(out, key=lambda i: (i["name"].lower(), i["id"]))


def read(root: Path, strings: dict[str, str], names: dict) -> dict:
    known = Entities(root / "Resources")
    return {
        "entities": {eid: machine(known, eid) for eid in MACHINES if eid != "BaseGasCondenser"},
        "machines": [{"id": eid, "ring": ring} for eid, ring in MACHINES.items()],
        "vessels": [vessel(known, eid) for eid in VESSELS],
        "grindable": grindable(known, names),
        "text": {k: v for k, v in strings.items() if k.startswith(TEXT)},
    }
