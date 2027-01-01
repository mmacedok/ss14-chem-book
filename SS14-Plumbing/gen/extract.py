"""Reads the Starlight prototypes and writes src/data/game.json, everything the simulator needs to know.

Usage: SS14_ROOT=path/to/space-station-14 python gen/extract.py
"""
from __future__ import annotations

import json
import os
import re
import subprocess
from pathlib import Path

import yaml
from PIL import ImageColor

import machines

ROOT = Path(os.environ.get("SS14_ROOT", "E:/Games/Starlight-SS14/server"))
PROTOTYPES = ROOT / "Resources/Prototypes"
OUT = Path(__file__).parents[1] / "src/data/game.json"
MACHINES = PROTOTYPES / "_Starlight/Entities/Structures/Piping/Plumbing"

# Components the simulator reads. Anything else on a plumbing entity is looks, sound or damage.
WANTED = (
    "PlumbingDevice", "PlumbingInlet", "PlumbingOutlet", "PlumbingReactor", "PlumbingFilter", "PlumbingInlineFilter",
    "PlumbingPillPress", "PlumbingSynthesizer", "PlumbingSmartDispenser", "PlumbingInput", "PlumbingOutput",
    "PlumbingManifold", "PlumbingConnectorAppearance", "Plungeable", "Drain", "DumpableSolution", "Charger",
    "ApcPowerReceiver", "RCDDeconstructable", "Flippable", "Rotatable", "AtmosPipeLayers", "AtmosPipeColor", "Sprite",
    "GenericVisualizer", "ExaminableSolution", "Tag", "Transform",
)


class Loader(getattr(yaml, "CSafeLoader", yaml.SafeLoader)):
    pass


def _tagged(loader, suffix, node):
    """Keep the C# class of !type: nodes under "!type"; other tags only mark partial prototypes."""
    name = suffix.removeprefix("type:")
    if isinstance(node, yaml.MappingNode):
        return loader.construct_mapping(node, deep=True) | {"!type": name}
    if isinstance(node, yaml.SequenceNode):
        return loader.construct_sequence(node, deep=True)
    value = loader.construct_scalar(node)
    return f"partial {value}" if suffix == "PartialOnly" else value or {"!type": name}


Loader.add_multi_constructor("!", _tagged)


def load_kinds(*kinds: str) -> dict[str, list[dict]]:
    found: dict[str, list[dict]] = {k: [] for k in kinds}
    marker = re.compile(rf"^- type: (?:!PartialOnly )?(?:{'|'.join(kinds)})\s*$", re.M)
    for path in sorted(PROTOTYPES.rglob("*.yml"), key=lambda p: str(p).lower()):  # the order Windows has
        text = path.read_text(encoding="utf-8-sig")
        if not marker.search(text):
            continue
        for raw in yaml.load(text, Loader=Loader) or []:
            kind = raw.get("type", "")
            if kind in found:
                found[kind].append(raw)
            elif kind.removeprefix("partial ") in found:
                found[kind.removeprefix("partial ")].append(raw | {"!partial": True})
    return found


def locale() -> dict[str, str]:
    strings = {}
    for path in (ROOT / "Resources/Locale/en-US").rglob("*.ftl"):
        for key, value in re.findall(r"^([\w-]+)[ \t]*=[ \t]*(.+)$", path.read_text(encoding="utf-8-sig"), re.M):
            strings[key] = value.strip()
    return strings


def parents(raw: dict) -> list[str]:
    value = raw.get("parent") or []
    return [value] if isinstance(value, str) else value


def inherit(raw: dict, by_id: dict[str, dict]) -> dict:
    """Plain field inheritance: the child wins, then the first parent. Parents outside by_id add nothing we read."""
    merged: dict = {}
    for parent in reversed(parents(raw)):
        if parent in by_id:
            merged |= inherit(by_id[parent], by_id)
    merged.pop("abstract", None)
    return merged | raw


def reagents(raws: list[dict], strings: dict[str, str]) -> dict:
    by_id = {r["id"]: r for r in raws if "!partial" not in r}
    for partial in (r for r in raws if "!partial" in r):
        if original := by_id.get(partial["id"]):
            for key in ("name", "color", "specificHeat", "physicalDesc", "desc", "group"):
                if key in partial:
                    original[key] = partial[key]
    out = {}
    for rid, raw in by_id.items():
        if raw.get("abstract"):
            continue
        full = inherit(raw, by_id)
        out[rid] = {
            "name": strings.get(full.get("name", ""), rid),
            "desc": strings.get(full.get("desc", ""), ""),
            "color": "#%02X%02X%02X" % ImageColor.getrgb(str(full.get("color", "white")))[:3],
            "heat": float(full.get("specificHeat", 1)),
            "group": full.get("group", "Unknown"),
        }
        if dries := float(full.get("evaporationSpeed", 0)):
            out[rid]["dries"] = dries
        # Reagents that settle on the floor before the rest of a spill: always, or only where a puddle already is.
        floor = {r["!type"] for r in full.get("tileReactions") or []}
        if settles := "always" if "SpillTileReaction" in floor else "joins" if "SpillIfPuddlePresentTileReaction" in floor else None:
            out[rid]["settles"] = settles
    return out


def reactions(raws: list[dict]) -> list[dict]:
    out = []
    for raw in raws:
        if "!partial" in raw:
            raise ValueError(f"{raw['id']}: partial reactions are not merged")
        out.append({
            "id": raw["id"],
            "reactants": [
                [rid, float(r.get("amount", 1)), bool(r.get("catalyst", False))]
                for rid, r in (raw.get("reactants") or {}).items()
            ],
            "products": [[rid, float(amount)] for rid, amount in (raw.get("products") or {}).items()],
            "minTemp": float(raw.get("minTemp", 0)),
            "maxTemp": float(raw["maxTemp"]) if "maxTemp" in raw else None,
            "priority": int(raw.get("priority", 0)),
            "quantized": bool(raw.get("quantized", False)),
            "conserveEnergy": bool(raw.get("conserveEnergy", True)),
            "mixer": raw.get("requiredMixerCategories"),
            "effects": raw.get("effects") or [],
        })
    return out


def components(raw: dict, by_id: dict[str, dict]) -> dict[str, dict]:
    """Components by type, merged field by field like the engine does: child, then first parent."""
    merged: dict[str, dict] = {}
    for parent in reversed(parents(raw)):
        if parent not in by_id:
            continue
        for kind, fields in components(by_id[parent], by_id).items():
            merged[kind] = merged.get(kind, {}) | fields
    for comp in raw.get("components") or []:
        fields = {k: v for k, v in comp.items() if k != "type"}
        merged[comp["type"]] = merged.get(comp["type"], {}) | fields
    return merged


def entities() -> dict:
    raws = [r for name in ("ducts.yml", "plumbing_machines.yml") for r in
            yaml.load((MACHINES / name).read_text(encoding="utf-8-sig"), Loader=Loader)]
    by_id = {r["id"]: r for r in raws}
    out = {}
    for rid, raw in by_id.items():
        if raw.get("abstract") or rid.startswith("Solution"):
            continue
        comps = components(raw, by_id)
        full = inherit(raw, by_id)
        solutions = []
        for ref in comps.get("SolutionManager", {}).get("solutions", []):
            fields = components(by_id[ref], by_id)["Solution"]
            solutions.append({
                "id": fields["id"],
                "maxVol": float(fields["solution"]["maxVol"]),
                "canReact": bool(fields["solution"].get("canReact", True)),
            })
        out[rid] = {
            "name": full["name"],
            "desc": full.get("description", ""),
            "nodes": [
                {"name": name, "dir": node["pipeDirection"], "layer": node.get("pipeLayer", "Primary")}
                for name, node in comps["NodeContainer"]["nodes"].items() if node["nodeGroupID"] == "Plumbing"
            ],
            "solutions": solutions,
            "comps": {k: comps[k] for k in WANTED if k in comps},
        }
    return out


def condenser() -> dict:
    """The gas condenser is an atmos machine that Starlight gave plumbing outlets. It isn't built with the RPLD."""
    def find(path: str, rid: str) -> dict:
        return next(r for r in yaml.load((PROTOTYPES / path).read_text(encoding="utf-8-sig"), Loader=Loader) if r.get("id") == rid)

    path = "Structures/Piping/Atmospherics/unary.yml"
    base = find(f"Entities/{path}", "BaseGasCondenser")
    comps = {c["type"]: {k: v for k, v in c.items() if k != "type"} for c in base["components"]}
    nodes = {}
    for part in (base, find(f"_Starlight/Partials/Entities/{path}", "BaseGasCondenser")):
        for comp in part["components"]:
            if comp["type"] == "NodeContainer":
                nodes |= comp["nodes"]
            else:
                comps[comp["type"]] = comps.get(comp["type"], {}) | {k: v for k, v in comp.items() if k != "type"}
    huge = find("Entities/Objects/base_solution.yml", "SolutionHuge")
    tank = next(c["solution"] for c in huge["components"] if c["type"] == "Solution")
    return {
        "name": base["name"],
        "desc": base["description"],
        "nodes": [{"name": name, "dir": node["pipeDirection"], "layer": "Primary"}
                  for name, node in nodes.items() if node["nodeGroupID"] == "Plumbing"],
        "solutions": [{"id": "tank", "maxVol": float(tank["maxVol"]), "canReact": bool(tank.get("canReact", True))}],
        "comps": {k: comps[k] for k in (*WANTED, "GasCondenser", "DrainableSolution") if k in comps},
    }


def gases(raws: list[dict]) -> dict:
    """What a condenser makes of each gas, and how much energy a mole of it takes."""
    return {r["id"]: {"reagent": r["reagent"], "heat": float(r["molarHeatCapacity"])}
            for r in raws if "!partial" not in r and "reagent" in r}


def rpld(strings: dict[str, str]) -> dict:
    recipes = {r["id"]: r for r in load_kinds("rcd")["rcd"]}
    tools = yaml.load((PROTOTYPES / "_Starlight/Entities/Objects/Tools/tools.yml").read_text(encoding="utf-8-sig"),
                      Loader=Loader)
    comps = {c["type"]: c for c in next(t for t in tools if t["id"] == "RPLD")["components"]}
    keep = ("id", "category", "sprite", "mode", "prototype", "mirrorPrototype", "cost", "delay", "hasLayers",
            "collisionMask")
    return {
        "charges": comps["LimitedCharges"]["maxCharges"],
        "recipes": [{k: recipes[i][k] for k in keep if k in recipes[i]} for i in comps["RCD"]["availablePrototypes"]],
        "text": {k: v for k, v in strings.items() if k.startswith(("rcd-", "rpld-", "plumbing-", "drain-component-", "atmos-pipe-layers-component-"))},
    }


def main() -> None:
    strings = locale()
    kinds = load_kinds("reagent", "reaction", "gas")
    commit = subprocess.run(["git", "-c", "safe.directory=*", "-C", str(ROOT), "log", "-1", "--format=%H %cs"],
                            capture_output=True, text=True, check=True, env=os.environ | {"GIT_OPTIONAL_LOCKS": "0"})
    sha, date = commit.stdout.split()
    data = {
        "source": {"commit": sha, "date": date},
        "reagents": reagents(kinds["reagent"], strings),
        "reactions": reactions(kinds["reaction"]),
        "gases": gases(kinds["gas"]),
        "entities": entities() | {"BaseGasCondenser": condenser()},
        "rpld": rpld(strings),
    }
    known = data["reagents"]
    more = machines.read(ROOT, strings, known)
    data["entities"] |= more["entities"]
    data |= {k: more[k] for k in ("machines", "vessels", "grindable")}
    data["rpld"]["text"] |= more["text"]
    for r in data["reactions"]:
        for rid in [x[0] for x in r["reactants"]] + [x[0] for x in r["products"]]:
            if rid not in known:
                raise ValueError(f"{r['id']}: unknown reagent {rid}")
    for gas, made in data["gases"].items():
        if made["reagent"] not in known:
            raise ValueError(f"{gas}: unknown reagent {made['reagent']}")
    OUT.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"{len(known)} reagents, {len(data['reactions'])} reactions, {len(data['entities'])} entities, "
          f"{len(data['rpld']['recipes'])} RPLD recipes, {len(data['machines'])} other machines, {len(data['grindable'])} things to grind, {OUT.stat().st_size // 1024} KB")


if __name__ == "__main__":
    main()
