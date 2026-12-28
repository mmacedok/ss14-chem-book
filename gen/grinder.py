"""Extracts grindable and juiceable items from Starlight's entity prototypes.

Mirrors SharedReagentGrinderSystem: an item can be ground when ExtractableComponent
names a non-empty solution, and juiced when it defines JuiceSolution.
"""
from __future__ import annotations

import re
from collections import Counter, defaultdict
from pathlib import Path

from PIL import ImageColor

import chem

SECTIONS = [
    "Materials and ores",
    "Plants and produce",
    "Food and meat",
    "Power cells",
    "Tools and items",
    "Plushies and toys",
    "Creatures",
]


def _merge_comp(base: dict, overlay: dict) -> dict:
    """Merges an inherited component with a child or partial overlay."""
    merged = dict(base)
    for key, val in overlay.items():
        if key == "solution" and isinstance(val, dict) and isinstance(merged.get("solution"), dict):
            merged["solution"] = dict(merged["solution"]) | val
        elif key == "solutions" and isinstance(val, dict) and isinstance(merged.get("solutions"), dict):
            sols = dict(merged["solutions"])
            for sk, sv in val.items():
                if isinstance(sv, dict) and isinstance(sols.get(sk), dict):
                    sols[sk] = dict(sols[sk]) | sv
                else:
                    sols[sk] = sv
            merged["solutions"] = sols
        else:
            merged[key] = val
    return merged


def _entity_ids(raw_id) -> list[str]:
    if isinstance(raw_id, str):
        return [raw_id]
    if isinstance(raw_id, dict) and raw_id.get("!type") == "CreateVariants":
        return [x for x in raw_id.get("values") or () if isinstance(x, str)]
    return []


def _parse_tint(value) -> tuple[int, int, int] | None:
    if not isinstance(value, str) or not value.strip():
        return None
    try:
        rgb = ImageColor.getrgb(value.strip())[:3]
    except ValueError:
        return None
    return None if rgb == (255, 255, 255) else rgb


def _normalize_reagents(rlist, known_names: dict[str, str]) -> list[list]:
    totals: dict[str, float] = {}
    for entry in rlist or ():
        if not isinstance(entry, dict):
            continue
        rid = entry.get("ReagentId")
        qty = entry.get("Quantity")
        if not rid or rid not in known_names or qty is None:
            continue
        try:
            amount = float(qty)
        except (TypeError, ValueError):
            continue
        if amount > 0:
            totals[rid] = totals.get(rid, 0.0) + amount
    ordered = sorted(totals.items(), key=lambda pair: (-pair[1], pair[0]))
    return [[rid, round(amount, 4)] for rid, amount in ordered]


def _classify(rel: str, comps: dict) -> str | None:
    if "Body/Parts/" in rel or "Body/Organs/" in rel:
        return None
    if "plushielizard_jobs.yml" in rel:
        return None
    if "Pill" in comps:
        return None
    if any(k in rel for k in ("/Materials/", "cable_coils.yml", "supermatter.yml",
                              "entropymote.yml", "solids.yml", "item_xenoartifacts.yml")):
        return "Materials and ores"
    if "Power/" in rel or "powercells" in rel or "cyberlimb.yml" in rel:
        return "Power cells"
    if any(k in rel for k in ("Plushies/", "superweh.yml", "toys.yml", "Clothing/", "rehydrateable.yml")):
        return "Plushies and toys"
    if "Produce" in comps or any(k in rel for k in ("Hydroponics/", "produce.yml", "leaves.yml", "spaceshroom.yml")):
        return "Plants and produce"
    if "Consumable/" in rel or "sugarcubes.yml" in rel:
        return "Food and meat"
    if "Mobs/" in rel:
        return "Creatures"
    return "Tools and items"


def _sprite_for(comps: dict, textures: Path) -> tuple[Path | None, tuple[int, int, int] | None]:
    sp = comps.get("Sprite")
    if not isinstance(sp, dict):
        return None, None
    base_rsi = sp.get("sprite")
    base_tint = sp.get("color")
    candidates: list[tuple[str | None, object, object]] = []
    if sp.get("state") is not None:
        candidates.append((base_rsi, sp["state"], base_tint))
    for layer in sp.get("layers") or ():
        if isinstance(layer, dict) and layer.get("state") is not None and layer.get("visible", True) is not False:
            candidates.append((layer.get("sprite") or base_rsi, layer["state"], layer.get("color") or base_tint))
    for rsi, state, color in candidates:
        if not isinstance(rsi, str):
            continue
        state_name = str(state)
        path = textures / rsi / f"{state_name}.png"
        if path.exists():
            return path, _parse_tint(color)
    if isinstance(base_rsi, str) and (textures / base_rsi).is_dir():
        pngs = sorted((textures / base_rsi).glob("*.png"))
        if pngs:
            return pngs[0], _parse_tint(base_tint)
    return None, None


def _qualifier(eid: str, section: str) -> str:
    low = eid.lower()
    if "cooked" in low or "fried" in low or "baked" in low:
        return "cooked"
    if "raw" in low or "meatball" in low:
        return "raw"
    if section == "Plushies and toys":
        return "toy"
    if section == "Plants and produce":
        return "produce"
    if "single" in low:
        return "single"
    if low.startswith("tp14"):
        return "TP"
    return ""


def _disambiguate(items: list[dict]) -> None:
    counts = Counter(item["name"].lower() for item in items)
    dupes = {name for name, count in counts.items() if count > 1}
    if not dupes:
        return
    used: Counter[str] = Counter()
    for item in items:
        if item["name"].lower() not in dupes:
            continue
        qual = _qualifier(item["id"], item["section"])
        label = f"{item['name']} ({qual})" if qual else item["name"]
        if used[label.lower()]:
            label = f"{item['name']} ({item['id']})"
        used[label.lower()] += 1
        item["name"] = label


def load_grinder(resources: Path, solver: chem.Solver) -> list[dict]:
    """Returns deduplicated grindable and juiceable items, cached in gen/.chem_cache.pkl."""
    fp = chem._resources_fingerprint(resources)
    stamp = Path(__file__).stat().st_mtime_ns
    cache = chem._read_cache()
    cached = cache.get("grinder")
    if (
        isinstance(cached, dict)
        and cached.get("sig") == fp
        and cached.get("stamp") == stamp
        and cached.get("resources") == str(resources)
        and all(Path(it["sprite"]).exists() for it in cached.get("data", ()))
    ):
        return cached["data"]

    yaml_mod, loader = chem._yaml()
    root = resources / "Prototypes"
    textures = resources / "Textures"
    entities: dict[str, tuple[Path, dict]] = {}
    partials: dict[str, list[dict]] = defaultdict(list)

    for path in chem._walk_files(root, ".yml"):
        raw = path.read_bytes()
        if b"- type: entity" not in raw and b"PartialOnly" not in raw:
            continue
        docs = yaml_mod.load(raw.decode("utf-8-sig"), Loader=loader) or []
        for doc in docs:
            if not isinstance(doc, dict):
                continue
            kind = doc.get("type")
            if kind not in ("entity", "partial entity"):
                continue
            for eid in _entity_ids(doc.get("id")):
                if kind == "entity":
                    entities[eid] = (path, doc)
                else:
                    partials[eid].append(doc)

    memo: dict[str, dict] = {}

    def resolve(eid: str, seen: frozenset[str] = frozenset()) -> dict:
        if eid in memo:
            return memo[eid]
        if eid in seen or eid not in entities:
            return {}
        _, doc = entities[eid]
        parents = doc.get("parent") or []
        if isinstance(parents, str):
            parents = [parents]
        comps: dict[str, dict] = {}
        next_seen = seen | {eid}
        # In RobustToolbox, earlier entries in `parent: [A, B]` take precedence over later ones.
        for parent in reversed(parents):
            for ct, comp in resolve(parent, next_seen).items():
                comps[ct] = _merge_comp(comps[ct], comp) if ct in comps else dict(comp)
        own = list(doc.get("components") or ())
        for pd in partials.get(eid, ()):
            own.extend(pd.get("components") or ())
        for comp in own:
            if not isinstance(comp, dict):
                continue
            ct = comp.get("type")
            if not ct:
                continue
            if comp.get("!type") == "Remove":
                comps.pop(ct, None)
            else:
                comps[ct] = _merge_comp(comps[ct], comp) if ct in comps else dict(comp)
        memo[eid] = comps
        return comps

    def resolve_field(eid: str, field: str, seen: frozenset[str] = frozenset()):
        if eid in seen or eid not in entities:
            return None
        _, doc = entities[eid]
        for pd in partials.get(eid, ()):
            if pd.get(field) is not None:
                return pd[field]
        if doc.get(field) is not None:
            return doc[field]
        parents = doc.get("parent") or []
        if isinstance(parents, str):
            parents = [parents]
        next_seen = seen | {eid}
        for parent in parents:
            val = resolve_field(parent, field, next_seen)
            if val is not None:
                return val
        return None

    def grind_reagents(comps: dict, gname: str) -> list[list]:
        rlist = None
        sol = comps.get("Solution")
        if isinstance(sol, dict) and sol.get("id", "solution") == gname:
            rlist = (sol.get("solution") or {}).get("reagents")
        if not rlist:
            scm = comps.get("SolutionContainerManager")
            if isinstance(scm, dict) and gname in (scm.get("solutions") or {}):
                rlist = ((scm["solutions"][gname]) or {}).get("reagents")
        if not rlist:
            sm = comps.get("SolutionManager")
            if isinstance(sm, dict):
                for sent in sm.get("solutionEnts") or ():
                    if not isinstance(sent, str):
                        continue
                    sc = resolve(sent).get("Solution")
                    if isinstance(sc, dict) and sc.get("id", "solution") == gname:
                        rlist = (sc.get("solution") or {}).get("reagents")
                        if rlist:
                            break
        return _normalize_reagents(rlist, solver.names)

    dedup: dict[tuple, dict] = {}
    for eid, (path, doc) in entities.items():
        if doc.get("abstract"):
            continue
        cats = doc.get("categories") or ()
        if "HideSpawnMenu" in cats or "DoNotMap" in cats:
            continue
        comps = resolve(eid)
        ext = comps.get("Extractable")
        if not isinstance(ext, dict):
            continue
        rel = path.relative_to(root).as_posix()
        section = _classify(rel, comps)
        if section is None:
            continue

        gname = ext.get("grindableSolutionName")
        grind = grind_reagents(comps, gname) if isinstance(gname, str) and gname else []
        juice_raw = ext.get("juiceSolution")
        juice = _normalize_reagents(juice_raw.get("reagents"), solver.names) if isinstance(juice_raw, dict) else []
        if not grind and not juice:
            continue

        sp_path, tint = _sprite_for(comps, textures)
        if sp_path is None:
            continue

        raw_name = resolve_field(eid, "name") or eid
        name = str(raw_name).strip()
        name = name[:1].upper() + name[1:]
        desc = str(resolve_field(eid, "description") or "").strip()

        key = (name.lower(), tuple(tuple(p) for p in grind), tuple(tuple(p) for p in juice))
        candidate = {
            "id": eid,
            "name": name,
            "section": section,
            "grind": grind,
            "juice": juice,
            "sprite": str(sp_path),
            "tint": list(tint) if tint else None,
            "stack": "Stack" in comps,
            "produce": "Produce" in comps,
            "desc": desc,
        }
        cur = dedup.get(key)
        if cur is None or (len(eid), eid) < (len(cur["id"]), cur["id"]):
            dedup[key] = candidate

    items = list(dedup.values())
    _disambiguate(items)
    sec_order = {sec: i for i, sec in enumerate(SECTIONS)}
    items.sort(key=lambda it: (sec_order[it["section"]], it["name"].lower(), it["id"]))

    chem._write_cache({
        "grinder": {
            "sig": fp,
            "stamp": stamp,
            "resources": str(resources),
            "data": items,
        }
    })
    return items
