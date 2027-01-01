"""Turns Starlight's reaction files into dispenser recipes."""
from __future__ import annotations

import hashlib
import itertools
import math
import os
import pickle
import re
from concurrent.futures import ThreadPoolExecutor
from fractions import Fraction
from pathlib import Path

RESOURCES = Path(os.environ.get("SS14_RESOURCES", "space-station-14/Resources"))
PROTOTYPES = RESOURCES / "Prototypes"
BUTTONS = (120, 60, 40, 30, 20, 15, 10, 5, 1)
ROOM_TEMP = 293.15
HARMLESS = {"AdjustSolutionThermalEnergy", "PopupMessage"}
MAX_ITERATIONS = 20  # ChemicalReactionSystem.MaxReactionIterations

_CACHE_FILE = Path(__file__).with_name(".chem_cache.pkl")
_CACHE_VERSION = 1
_YAML_LOADER = None
_RE_FTL = re.compile(r"^([\w-]+)[ \t]*=[ \t]*(.+)$", re.M)
_RE_COLOR = re.compile(r"#([0-9a-fA-F]{6})")
_CANCELLED = object()


class Removed(str):
    """An entry that a partial takes out of a list."""


class Cleared(list):
    """A list of a partial prototype that replaces the original instead of adding to it."""


def _yaml():
    """Import PyYAML and configure the C loader only when actually parsing YAML files."""
    global _YAML_LOADER
    if _YAML_LOADER is None:
        import yaml

        # libyaml, when PyYAML ships it, reads the game's files several times faster.
        class _Loader(getattr(yaml, "CSafeLoader", yaml.SafeLoader)):
            pass

        def _untagged(loader: yaml.SafeLoader, suffix: str, node: yaml.Node):
            """The game's !type: tags name C# classes: keep what they hold, and the class of a mapping."""
            if isinstance(node, yaml.MappingNode):
                return loader.construct_mapping(node, deep=True) | {"!type": suffix.removeprefix("type:")}
            if isinstance(node, yaml.SequenceNode):
                items = loader.construct_sequence(node, deep=True)
                return Cleared(items) if suffix == "Clear" else items
            if suffix == "PartialOnly":
                return "partial " + loader.construct_scalar(node)
            if suffix == "Remove" and node.value:
                return Removed(node.value)
            # A bare tag with no fields still names its class.
            return loader.construct_scalar(node) or {"!type": suffix.removeprefix("type:")}

        _Loader.add_multi_constructor("!", _untagged)
        _YAML_LOADER = (yaml, _Loader)
    return _YAML_LOADER


def _load(path: Path) -> list:
    yaml, loader = _yaml()
    return yaml.load(path.read_text(encoding="utf-8-sig"), Loader=loader) or []


def _scan_dir(path: str, suffix: str) -> list[tuple[str, int, int]]:
    out: list[tuple[str, int, int]] = []
    stack = [path]
    while stack:
        d = stack.pop()
        with os.scandir(d) as it:
            for e in it:
                if e.is_dir(follow_symlinks=False):
                    stack.append(e.path)
                elif e.name.endswith(suffix):
                    st = e.stat(follow_symlinks=False)
                    out.append((e.path, st.st_size, st.st_mtime_ns))
    return out


def _walk_files(root: Path, suffix: str) -> list[Path]:
    out: list[str] = []
    stack = [str(root)]
    while stack:
        d = stack.pop()
        with os.scandir(d) as it:
            for e in it:
                if e.is_dir(follow_symlinks=False):
                    stack.append(e.path)
                elif e.name.endswith(suffix):
                    out.append(e.path)
    out.sort()
    return [Path(p) for p in out]


def _prototypes(root: Path, kind: str):
    """Every prototype of one type, whichever folder a fork keeps it in."""
    needle = f"- type: {kind}".encode("ascii")
    marker = re.compile(rf"^- type: {kind}\s*$", re.M)
    for path in _walk_files(root, ".yml"):
        raw_bytes = path.read_bytes()
        if needle not in raw_bytes:
            continue
        text = raw_bytes.decode("utf-8-sig")
        if marker.search(text):
            yaml, loader = _yaml()
            for raw in yaml.load(text, Loader=loader) or []:
                if raw.get("type") == kind:
                    yield path, raw


def _code_stamp() -> tuple[int, int]:
    here = Path(__file__)
    facts_py = here.with_name("facts.py")
    return (
        here.stat().st_mtime_ns,
        facts_py.stat().st_mtime_ns if facts_py.exists() else 0,
    )


def _resources_fingerprint(resources: Path) -> bytes:
    """Fast parallel fingerprint of every .yml and .ftl file under resources."""
    tasks: list[tuple[str, str]] = []
    items: list[tuple[str, int, int]] = []
    for sub, suffix in (("Prototypes", ".yml"), ("Locale/en-US", ".ftl")):
        base = resources / sub
        if not base.exists():
            continue
        with os.scandir(base) as it:
            for e in it:
                if e.is_dir(follow_symlinks=False):
                    tasks.append((e.path, suffix))
                elif e.name.endswith(suffix):
                    st = e.stat(follow_symlinks=False)
                    items.append((e.path, st.st_size, st.st_mtime_ns))
    if tasks:
        with ThreadPoolExecutor(max_workers=min(8, len(tasks))) as pool:
            for chunk in pool.map(lambda args: _scan_dir(*args), tasks):
                items.extend(chunk)
    items.sort()
    h = hashlib.blake2b(digest_size=16)
    h.update(str(resources).encode("utf-8"))
    for p, sz, mt in items:
        h.update(f"\n{p}|{sz}|{mt}".encode("utf-8"))
    return h.digest()


def _read_cache() -> dict:
    try:
        if _CACHE_FILE.exists():
            data = pickle.loads(_CACHE_FILE.read_bytes())
            if isinstance(data, dict) and data.get("version") == _CACHE_VERSION and data.get("code") == _code_stamp():
                return data
    except Exception:
        pass
    return {}


def _write_cache(update: dict) -> None:
    try:
        cache = _read_cache()
        cache["version"] = _CACHE_VERSION
        cache["code"] = _code_stamp()
        cache.update(update)
        tmp = _CACHE_FILE.with_suffix(".tmp")
        tmp.write_bytes(pickle.dumps(cache, protocol=pickle.HIGHEST_PROTOCOL))
        os.replace(tmp, _CACHE_FILE)
    except OSError:
        pass


def load_dispensable(root: Path = PROTOTYPES) -> tuple[set[str], set[str]]:
    """Reagents in a filled chem dispenser: (from its jugs, generated by the machine)."""
    jugs: set[str] = set()
    generated: set[str] = set()
    for entity in _load(root / "Entities/Structures/Dispensers/chem.yml"):
        for comp in entity.get("components", []):
            generated.update(comp.get("generatableReagents") or {})
            if comp.get("type") == "EntityTableContainerFill":
                for child in comp["containers"]["storagebase"]["children"]:
                    jugs.add(child["id"].removeprefix("Jug"))
    return jugs, generated


def _load_locale_strings(resources: Path) -> dict[str, str]:
    strings: dict[str, str] = {}
    for path in _walk_files(resources / "Locale/en-US", ".ftl"):
        text = path.read_text(encoding="utf-8-sig")
        for key, val in _RE_FTL.findall(text):
            strings[key] = val.strip()
    return strings


def load_reagents(resources: Path = RESOURCES, *, _strings: dict[str, str] | None = None,
                  _raw_reagents: list[tuple[Path, dict]] | None = None) -> tuple[dict, dict, dict, dict]:
    """By id: English name (the label on its dispenser card), specific heat, colour, (group, file)."""
    strings = _load_locale_strings(resources) if _strings is None else _strings
    names: dict[str, str] = {}
    heat: dict[str, float] = {}
    colors: dict[str, tuple] = {}
    groups: dict[str, tuple[str, str]] = {}
    source = _prototypes(resources / "Prototypes", "reagent") if _raw_reagents is None else _raw_reagents
    for path, raw in source:
        rid = raw["id"]
        names[rid] = strings.get(raw.get("name", ""), rid)
        heat[rid] = float(raw.get("specificHeat", 1.0))
        groups[rid] = raw.get("group", ""), path.name
        if match := _RE_COLOR.match(str(raw.get("color", ""))):
            colors[rid] = tuple(bytes.fromhex(match[1]))
    return names, heat, colors, groups


def load_reactions(root: Path = PROTOTYPES, *, _raw_reactions: list[tuple[Path, dict]] | None = None) -> list[dict]:
    reactions = []
    source = _prototypes(root, "reaction") if _raw_reactions is None else _raw_reactions
    for _, raw in source:
        reactants = raw.get("reactants") or {}
        reactions.append({
            "id": raw["id"],
            "need": {k: Fraction(str(v.get("amount", 1))) for k, v in reactants.items() if not v.get("catalyst")},
            "catalysts": {k: Fraction(str(v.get("amount", 1))) for k, v in reactants.items() if v.get("catalyst")},
            "products": {k: Fraction(str(v)) for k, v in (raw.get("products") or {}).items()},
            "priority": raw.get("priority", 0),
            "quantized": bool(raw.get("quantized")),
            # Cooling, warming and messages are harmless: everything else does something in the world.
            "effects": sorted({e.get("!type", "") for e in raw.get("effects") or []} - HARMLESS),
            "min_temp": float(raw.get("minTemp", 0)),
            "max_temp": float(raw.get("maxTemp", math.inf)),
            "conserve": raw.get("conserveEnergy", True),
            "mixer": list(raw.get("requiredMixerCategories") or []),
        })
    reactions.sort(key=game_order)
    return reactions


def game_order(r: dict) -> tuple:
    """The game's order (ReactionPrototype.CompareTo): priority, then fewer products, then id."""
    return -r["priority"], len(r["products"]), r["id"]


_FEWEST: list[tuple[int, ...]] = [()]
_CLICKS_SORTED: list[list[int]] = [[]]
_CLICKS_100: list[tuple[int, ...]] = [()]


def clicks(amount: int) -> list[int]:
    """Fewest dispenser button presses adding up to `amount`."""
    for total in range(len(_FEWEST), amount + 1):
        best = min((_FEWEST[total - b] + (b,) for b in BUTTONS if b <= total), key=len)
        _FEWEST.append(best)
        s = sorted(best, reverse=True)
        _CLICKS_SORTED.append(s)
        _CLICKS_100.append(tuple(b * 100 for b in s))
    return list(_CLICKS_SORTED[amount])


def _clicks_tuple(amount: int) -> list[int]:
    if amount >= len(_CLICKS_SORTED):
        clicks(amount)
    return _CLICKS_SORTED[amount]


def _clicks_100(amount: int) -> tuple[int, ...]:
    if amount >= len(_CLICKS_100):
        clicks(amount)
    return _CLICKS_100[amount]


def presses(adds: list[tuple[str, int]]) -> list[tuple[str, int]]:
    """The additions as the dispenser makes them: one (reagent, button) per press."""
    return [(reagent, b) for reagent, amount in adds for b in _clicks_tuple(amount)]


# Containers that go in the dispenser and let their contents react (a cryostasis beaker does not).
CONTAINERS = ("ChemistryEmptyVialSmall", "ChemistryEmptyVial", "Beaker", "LargeBeaker", "SilverBeaker", "GoldenBeaker",
              "SyndicateBluespaceBeaker", "Jug", "SilverJug", "BluespaceBeaker")
CONTAINER_FILES = ("Entities/Objects/base_solution.yml", "Entities/Objects/Specific/Chemistry/chemistry.yml",
                   "Entities/Objects/Specific/Chemistry/chemistry-vials.yml",
                   "Entities/Objects/Specific/Chemistry/chemical-containers.yml",
                   "_Starlight/Entities/Objects/Specific/chemistry.yml")


def _containers_sig(resources: Path) -> tuple:
    root = resources / "Prototypes"
    files = [root / f for f in CONTAINER_FILES]
    partials_dir = root / "_Starlight/Partials/Entities/Objects/Specific/Chemistry"
    if partials_dir.exists():
        files.extend(sorted(partials_dir.glob("*.yml")))
    sig = [str(resources)]
    for p in files:
        if p.exists():
            st = p.stat()
            sig.append((str(p), st.st_size, st.st_mtime_ns))
    return tuple(sig)


def load_containers(resources: Path = RESOURCES) -> list[dict]:
    """Name, size and sprite of each container, smallest first, as the game defines them."""
    sig = _containers_sig(resources)
    cache = _read_cache()
    cached = cache.get("containers")
    if cached and cached.get("sig") == sig:
        rows = [{"name": c["name"], "size": c["size"], "sprite": Path(c["sprite"])} for c in cached["data"]]
        if all(c["sprite"].exists() for c in rows):
            return rows

    root = resources / "Prototypes"
    entities = {e["id"]: e for f in CONTAINER_FILES for e in _load(root / f) if e.get("type") == "entity"}
    # Starlight's partial files change single components of upstream entities.
    partials = {e["id"]: e for f in (root / "_Starlight/Partials/Entities/Objects/Specific/Chemistry").glob("*.yml")
                for e in _load(f)}

    def look(ident: str, get):
        for entity in (partials.get(ident), entities.get(ident)):
            if entity and (value := get(entity)):
                return value
        parents = entities.get(ident, {}).get("parent") or []
        for parent in [parents] if isinstance(parents, str) else parents:
            if value := look(parent, get):
                return value
        return None

    def component(kind: str, value):
        return lambda e: next((v for c in e.get("components") or [] if c["type"] == kind and (v := value(c))), None)

    found = []
    for ident in CONTAINERS:
        sprite = look(ident, component("Sprite", lambda c: c.get("sprite")))
        state = look(ident, component("Sprite", lambda c: c.get("state") or (c.get("layers") or [{}])[0].get("state")))
        found.append({"name": look(ident, lambda e: e.get("name")),
                      "size": look(ident, component("Solution", lambda c: (c.get("solution") or {}).get("maxVol"))),
                      # Vials and jugs name their picture elsewhere; their empty icon is the one to show.
                      "sprite": next(p for s in (state, "icon_empty")
                                     if (p := resources / "Textures" / sprite / f"{s}.png").exists())})
    found.sort(key=lambda c: c["size"])
    _write_cache({"containers": {
        "sig": sig,
        "data": [{"name": c["name"], "size": c["size"], "sprite": str(c["sprite"])} for c in found],
    }})
    return found


def _apply_partials(reagents: list[tuple[Path, dict]], partials: list[dict]) -> None:
    """Starlight's changes to what the base game's reagents do: effects are added, unless the list is cleared."""
    by_id = {raw["id"]: raw for _, raw in reagents}
    for partial in partials:
        if not (raw := by_id.get(partial["id"])):
            continue
        stages = raw.setdefault("metabolisms", {})
        for stage, changes in (partial.get("metabolisms") or {}).items():
            merged = stages[stage] = dict(stages.get(stage) or {})
            for key, value in changes.items():
                if key == "effects":
                    if any("!type" not in e or e["!type"] in ("Remove", "Clear") for e in value):
                        raise ValueError(f"{partial['id']}: a kind of partial effect this cannot merge")
                    kept = [] if isinstance(value, Cleared) else merged.get("effects") or []
                    value = [*kept, *value]
                merged[key] = value


def _scan_reagents_and_reactions(root: Path) -> tuple[list[tuple[Path, dict]], list[tuple[Path, dict]]]:
    """Single pass over Prototypes/*.yml to load both reagents and reactions without caching file texts."""
    reagents: list[tuple[Path, dict]] = []
    reactions: list[tuple[Path, dict]] = []
    partials: list[dict] = []
    re_reagent = re.compile(r"^- type: (?:!PartialOnly )?reagent\s*$", re.M)
    re_reaction = re.compile(r"^- type: reaction\s*$", re.M)
    yaml_mod = None
    loader = None
    for path in _walk_files(root, ".yml"):
        raw_bytes = path.read_bytes()
        has_r = b"- type: reagent" in raw_bytes or b"- type: !PartialOnly reagent" in raw_bytes
        has_x = b"- type: reaction" in raw_bytes
        if not has_r and not has_x:
            continue
        text = raw_bytes.decode("utf-8-sig")
        want_r = has_r and bool(re_reagent.search(text))
        want_x = has_x and bool(re_reaction.search(text))
        if not want_r and not want_x:
            continue
        if yaml_mod is None:
            yaml_mod, loader = _yaml()
        for raw in yaml_mod.load(text, Loader=loader) or []:
            kind = raw.get("type")
            if want_r and kind == "reagent":
                reagents.append((path, raw))
            elif kind == "partial reagent":
                partials.append(raw)
            elif kind == "partial reaction":
                raise ValueError(f"{path}: partial reactions are not merged")
            elif want_x and kind == "reaction":
                reactions.append((path, raw))
    _apply_partials(reagents, partials)
    return reagents, reactions


def _load_game_cache(resources: Path) -> dict | None:
    sig = _resources_fingerprint(resources)
    cache = _read_cache()
    game = cache.get("game")
    if game and game.get("sig") == sig and game.get("resources") == str(resources):
        return game
    return None


def load_game_bundle(resources: Path = RESOURCES) -> tuple[Solver, dict]:
    """Load Solver and raw Facts data with a single filesystem validation pass and shared disk cache."""
    sig = _resources_fingerprint(resources)
    cache = _read_cache()
    game = cache.get("game")
    if game and game.get("sig") == sig and game.get("resources") == str(resources):
        solver = Solver._from_cache(game)
        return solver, game["facts"]

    root = resources / "Prototypes"
    strings = _load_locale_strings(resources)
    raw_reagents, raw_reactions = _scan_reagents_and_reactions(root)
    jugs, generated = load_dispensable(root)
    reactions = load_reactions(root, _raw_reactions=raw_reactions)
    names, heat, colors, groups = load_reagents(resources, _strings=strings, _raw_reagents=raw_reagents)

    import facts as facts_mod
    facts_data = facts_mod._build_data(resources, strings=strings, raw_reagents=raw_reagents)

    game_data = {
        "resources": str(resources),
        "sig": sig,
        "jugs": jugs,
        "generated": generated,
        "reactions": reactions,
        "names": names,
        "heat": heat,
        "colors": colors,
        "groups": groups,
        "facts": facts_data,
    }
    solver = Solver._from_cache(game_data)
    game_data["craftable"] = solver.craftable()
    solver._cached_craftable = list(game_data["craftable"])
    solver._cached_rx_len = len(solver.reactions)
    _write_cache({"game": game_data})
    return solver, facts_data


class Solver:
    def __init__(self, resources: Path = RESOURCES) -> None:
        cached = _load_game_cache(resources)
        if cached is not None:
            self._init_from_dict(cached)
            return
        root = resources / "Prototypes"
        strings = _load_locale_strings(resources)
        raw_reagents, raw_reactions = _scan_reagents_and_reactions(root)
        self.jugs, self.generated = load_dispensable(root)
        self.base = self.jugs | self.generated
        self.reactions = load_reactions(root, _raw_reactions=raw_reactions)
        self.names, self.heat, self.colors, self.groups = load_reagents(
            resources, _strings=strings, _raw_reagents=raw_reagents
        )
        self.best: dict = {}  # book.py's cheapest reaction per reagent.
        self._cached_craftable: list[str] | None = None
        self._cached_rx_len: int = -1

    @classmethod
    def _from_cache(cls, data: dict) -> Solver:
        obj = cls.__new__(cls)
        obj._init_from_dict(data)
        return obj

    def _init_from_dict(self, data: dict) -> None:
        self.jugs = set(data["jugs"])
        self.generated = set(data["generated"])
        self.base = self.jugs | self.generated
        self.reactions = data["reactions"]
        self.names = data["names"]
        self.heat = data["heat"]
        self.colors = data["colors"]
        self.groups = data["groups"]
        self.best = {}
        self._cached_craftable = list(data["craftable"]) if "craftable" in data else None
        self._cached_rx_len = len(self.reactions) if self._cached_craftable is not None else -1

    def _at_room(self, r: dict) -> bool:
        """Happens by itself in a beaker, without a heater or a mixer."""
        return not r["mixer"] and r["min_temp"] <= ROOM_TEMP <= r["max_temp"]

    def _get_rx_index(self):
        """Lazily build compiled reaction tables and bitmasks for fast simulation; safe with Solver.__new__."""
        reactions = self.reactions
        key = (id(reactions), len(reactions))
        if getattr(self, "_rx_key", None) == key:
            return self._rx_index
        active = []
        r_bit: dict[str, int] = {}
        by_reactant: dict[str, list[int]] = {}
        by_reactant_masks: dict[str, list[tuple[int, int]]] = {}
        next_bit = 1
        for r in reactions:
            if r["mixer"] or not r["need"]:
                continue
            idx = len(active)
            need_items = tuple(r["need"].items())
            cat_items = tuple(r["catalysts"].items())
            prod_items = tuple(r["products"].items())
            all_int = (
                all(v.denominator == 1 for _, v in need_items)
                and all(v.denominator == 1 for _, v in cat_items)
                and all(v.denominator == 1 for _, v in prod_items)
            )
            need_int = tuple((k, int(v)) for k, v in need_items) if all_int else None
            cat_int = tuple((k, int(v) * 100) for k, v in cat_items) if all_int else None
            prod_int = tuple((k, int(v)) for k, v in prod_items) if all_int else None
            is_hazard = not prod_items or bool(r["effects"])
            need_keys = tuple(r["need"].keys())
            nmask = 0
            for k in need_keys:
                b = r_bit.get(k)
                if b is None:
                    b = next_bit
                    r_bit[k] = b
                    next_bit <<= 1
                nmask |= b
            active.append((
                idx, need_keys, need_items, cat_items, prod_items,
                bool(r["quantized"]), r["min_temp"], r["max_temp"],
                bool(r["conserve"]), is_hazard, all_int, need_int, cat_int, prod_int,
            ))
            for k in need_keys:
                by_reactant.setdefault(k, []).append(idx)
                by_reactant_masks.setdefault(k, []).append((idx, nmask))
        by_reactant_t = {k: tuple(v) for k, v in by_reactant.items()}
        by_reactant_masks_t = {k: tuple(v) for k, v in by_reactant_masks.items()}
        index = (active, by_reactant_t, r_bit, by_reactant_masks_t)
        self._rx_key = key
        self._rx_index = index
        return index

    def _get_product_indices(self):
        reactions = self.reactions
        key = (id(reactions), len(reactions))
        if getattr(self, "_prod_key", None) == key:
            return self._prod_room, self._prod_all
        room: dict[str, list[dict]] = {}
        all_p: dict[str, list[dict]] = {}
        for r in reactions:
            need = r["need"]
            is_room = self._at_room(r) and not r["catalysts"]
            for p in r["products"]:
                if is_room:
                    room.setdefault(p, []).append(r)
                if need and p not in need:
                    all_p.setdefault(p, []).append(r)
        self._prod_key = key
        self._prod_room = room
        self._prod_all = all_p
        return room, all_p

    def _simulate_exact_from(
        self,
        adds,
        start_idx: int,
        beaker: dict[str, Fraction],
        temp: float,
        peak: Fraction,
        hazard: bool,
        held: float | None,
        active,
        by_reactant,
        max_peak: Fraction | None = None,
        stop_on_hazard: bool = False,
        already_added: bool = False,
    ) -> tuple[dict, Fraction, bool]:
        """Exact Fraction simulator using reactant indexing."""
        heat_get = self.heat.get
        generated = self.generated
        by_r_get = by_reactant.get
        ready: set[int] = set()
        for k, v in list(beaker.items()):
            if v <= 0:
                del beaker[k]
        for k in beaker:
            for idx in by_r_get(k, ()):
                if all(rk in beaker for rk in active[idx][1]):
                    ready.add(idx)

        def capacity() -> float:
            return sum(float(q) * heat_get(k, 1.0) for k, q in beaker.items())

        vol = sum(beaker.values(), Fraction(0))
        first_iter = True
        for i in range(start_idx, len(adds)):
            if not (first_iter and already_added):
                reagent, amount = adds[i]
                if not isinstance(amount, Fraction):
                    amount = Fraction(amount)
                if amount:
                    if not held and reagent not in generated:
                        before = capacity()
                        prev = beaker.get(reagent)
                        if prev is None:
                            beaker[reagent] = amount
                            for idx in by_r_get(reagent, ()):
                                if all(rk in beaker for rk in active[idx][1]):
                                    ready.add(idx)
                        else:
                            beaker[reagent] = prev + amount
                        after = before + float(amount) * heat_get(reagent, 1.0)
                        if after:
                            temp = (before * temp + float(amount) * heat_get(reagent, 1.0) * ROOM_TEMP) / after
                    else:
                        prev = beaker.get(reagent)
                        if prev is None:
                            beaker[reagent] = amount
                            for idx in by_r_get(reagent, ()):
                                if all(rk in beaker for rk in active[idx][1]):
                                    ready.add(idx)
                        else:
                            beaker[reagent] = prev + amount
                    vol += amount
                    if vol > peak:
                        peak = vol
                        if max_peak is not None and peak > max_peak:
                            return beaker, peak, hazard
            first_iter = False

            if not ready:
                continue
            for _ in range(MAX_ITERATIONS):
                if not ready:
                    break
                fired = False
                candidates = tuple(ready) if len(ready) == 1 else sorted(ready)
                for idx in candidates:
                    rx = active[idx]
                    if not rx[6] <= temp <= rx[7]:
                        continue
                    cat_items = rx[3]
                    if cat_items:
                        quantized = rx[5]
                        ok = True
                        for ck, cv in cat_items:
                            have = beaker.get(ck)
                            if have is None or (quantized and have < cv):
                                ok = False
                                break
                        if not ok:
                            continue
                    need_items = rx[2]
                    units = min(beaker[nk] / nv for nk, nv in need_items)
                    units = Fraction(math.floor(units)) if rx[5] else Fraction(math.floor(units * 100), 100)
                    if not units:
                        continue
                    energy = capacity() * temp if (not held and rx[8]) else 0.0
                    for nk, nv in need_items:
                        dv = nv * units
                        rem = beaker[nk] - dv
                        vol -= dv
                        if rem <= 0:
                            del beaker[nk]
                            ready.difference_update(by_r_get(nk, ()))
                        else:
                            beaker[nk] = rem
                    for pk, pv in rx[4]:
                        dv = pv * units
                        vol += dv
                        prev = beaker.get(pk)
                        if prev is None:
                            beaker[pk] = dv
                            for ridx in by_r_get(pk, ()):
                                if all(rk in beaker for rk in active[ridx][1]):
                                    ready.add(ridx)
                        else:
                            beaker[pk] = prev + dv
                    if not held and rx[8]:
                        after = capacity()
                        if after > 0:
                            temp = energy / after
                    if rx[9]:
                        hazard = True
                        if stop_on_hazard:
                            return beaker, peak, True
                    if vol > peak:
                        peak = vol
                        if max_peak is not None and peak > max_peak:
                            return beaker, peak, hazard
                    fired = True
                    break
                if not fired:
                    break
        return {k: v for k, v in beaker.items() if v > Fraction(1, 100)}, peak, hazard

    def _simulate_fast(
        self,
        adds: list[tuple[str, int]],
        held: float | None = None,
        max_peak_100: int | None = None,
        stop_on_hazard: bool = False,
        target_only: str | None = None,
    ) -> tuple[dict[str, Fraction], Fraction, bool]:
        """Integer centi-unit (1u = 100) simulator with bitmask reaction matching."""
        active, by_reactant, r_bit, by_reactant_masks = self._get_rx_index()
        heat_get = self.heat.get
        generated = self.generated
        by_r_ids_get = by_reactant.get
        by_r_masks_get = by_reactant_masks.get
        r_bit_get = r_bit.get
        beaker: dict[str, int] = {}
        present_mask = 0
        ready: set[int] = set()
        temp = held or ROOM_TEMP
        vol = 0
        peak = 0
        hazard = False

        for i, (reagent, amt_100) in enumerate(adds):
            if amt_100:
                if not held and reagent not in generated and temp != ROOM_TEMP:
                    before = sum(q * heat_get(k, 1.0) for k, q in beaker.items())
                    prev = beaker.get(reagent)
                    if prev is None:
                        beaker[reagent] = amt_100
                        bit = r_bit_get(reagent, 0)
                        if bit:
                            present_mask |= bit
                            for idx, nmask in by_r_masks_get(reagent, ()):
                                if (present_mask & nmask) == nmask:
                                    ready.add(idx)
                    else:
                        beaker[reagent] = prev + amt_100
                    dh = amt_100 * heat_get(reagent, 1.0)
                    after = before + dh
                    if after:
                        temp = (before * temp + dh * ROOM_TEMP) / after
                else:
                    prev = beaker.get(reagent)
                    if prev is None:
                        beaker[reagent] = amt_100
                        bit = r_bit_get(reagent, 0)
                        if bit:
                            present_mask |= bit
                            for idx, nmask in by_r_masks_get(reagent, ()):
                                if (present_mask & nmask) == nmask:
                                    ready.add(idx)
                    else:
                        beaker[reagent] = prev + amt_100
                vol += amt_100
                if vol > peak:
                    peak = vol
                    if max_peak_100 is not None and peak > max_peak_100:
                        return {}, Fraction(peak, 100), hazard

            if not ready:
                continue
            for _ in range(MAX_ITERATIONS):
                if not ready:
                    break
                fired = False
                candidates = tuple(ready) if len(ready) == 1 else sorted(ready)
                for idx in candidates:
                    rx = active[idx]
                    if not rx[6] <= temp <= rx[7]:
                        continue
                    if not rx[10]:
                        # Non-integer stoichiometry: continue from this exact state with exact Fraction arithmetic.
                        f_beaker = {k: Fraction(v, 100) for k, v in beaker.items()}
                        f_adds = [(r, Fraction(a, 100)) for r, a in adds]
                        f_max = Fraction(max_peak_100, 100) if max_peak_100 is not None else None
                        return self._simulate_exact_from(
                            f_adds, i, f_beaker, temp, Fraction(peak, 100), hazard,
                            held, active, by_reactant, f_max, stop_on_hazard, already_added=True,
                        )
                    cat_int = rx[12]
                    if cat_int:
                        quantized = rx[5]
                        ok = True
                        for ck, cv100 in cat_int:
                            have = beaker.get(ck)
                            if have is None or (quantized and have < cv100):
                                ok = False
                                break
                        if not ok:
                            continue
                    need_int = rx[11]
                    if rx[5]:
                        u = min(beaker[nk] // (nv * 100) for nk, nv in need_int)
                        if not u:
                            continue
                        u100 = u * 100
                    else:
                        u100 = min(beaker[nk] // nv for nk, nv in need_int)
                        if not u100:
                            continue
                    conserve = not held and rx[8]
                    energy = sum(q * heat_get(k, 1.0) for k, q in beaker.items()) * temp if conserve else 0.0
                    for nk, nv in need_int:
                        dv = nv * u100
                        rem = beaker[nk] - dv
                        vol -= dv
                        if rem <= 0:
                            del beaker[nk]
                            bit = r_bit_get(nk, 0)
                            if bit:
                                present_mask &= ~bit
                                ready.difference_update(by_r_ids_get(nk, ()))
                        else:
                            beaker[nk] = rem
                    for pk, pv in rx[13]:
                        dv = pv * u100
                        vol += dv
                        prev = beaker.get(pk)
                        if prev is None:
                            beaker[pk] = dv
                            bit = r_bit_get(pk, 0)
                            if bit:
                                present_mask |= bit
                                for ridx, nmask in by_r_masks_get(pk, ()):
                                    if (present_mask & nmask) == nmask:
                                        ready.add(ridx)
                        else:
                            beaker[pk] = prev + dv
                    if conserve:
                        after = sum(q * heat_get(k, 1.0) for k, q in beaker.items())
                        if after > 0:
                            temp = energy / after
                    if rx[9]:
                        hazard = True
                        if stop_on_hazard:
                            return {}, Fraction(peak, 100), True
                    if vol > peak:
                        peak = vol
                        if max_peak_100 is not None and peak > max_peak_100:
                            return {}, Fraction(peak, 100), hazard
                    fired = True
                    break
                if not fired:
                    break
        if target_only is not None:
            tval = beaker.get(target_only, 0)
            if tval <= 1:
                return {}, Fraction(0), hazard
            for k, v in beaker.items():
                if v > 1 and k != target_only:
                    return {}, Fraction(0), hazard
            return {target_only: Fraction(tval, 100)}, Fraction(peak, 100), hazard
        return {k: Fraction(v, 100) for k, v in beaker.items() if v > 1}, Fraction(peak, 100), hazard

    def simulate(self, adds: list[tuple[str, Fraction]], held: float | None = None) -> tuple[dict, Fraction, bool]:
        """Mimics ChemicalReactionSystem after each addition; `held` keeps the beaker at that temperature.

        Returns (beaker contents, peak volume, whether a reaction with no product or with effects went off).
        """
        fast_adds: list[tuple[str, int]] = []
        for reagent, amount in adds:
            if isinstance(amount, int):
                fast_adds.append((reagent, amount * 100))
            elif isinstance(amount, Fraction) and 100 % amount.denominator == 0:
                fast_adds.append((reagent, amount.numerator * (100 // amount.denominator)))
            else:
                active, by_reactant, _, _ = self._get_rx_index()
                return self._simulate_exact_from(
                    adds, 0, {}, held or ROOM_TEMP, Fraction(0), False, held, active, by_reactant
                )
        return self._simulate_fast(fast_adds, held)

    def _plans(self, target: str, seen: frozenset = frozenset()):
        """Yield ways to make 1u of target as ordered (reagent, amount) additions."""
        if target in self.base:
            yield [(target, Fraction(1))]
            return
        if target in seen or len(seen) > 4:
            return
        room, _ = self._get_product_indices()
        for r in room.get(target, ()):
            units = 1 / r["products"][target]
            needs = list(r["need"].items())
            # Intermediates go in first, so loose base reagents cannot react with their ingredients;
            # the order of the base reagents matters for side reactions, so every order is tried.
            middle = [kv for kv in needs if kv[0] not in self.base]
            for bases in itertools.permutations([kv for kv in needs if kv[0] in self.base]):
                ordered = middle + list(bases)
                # A few ways to make each ingredient; solve() keeps the best combination that comes out clean.
                options = [list(itertools.islice(self._plans(name, seen | {target}), 3)) for name, _ in ordered]
                for combo in itertools.product(*options):
                    yield [(n, a * coef * units) for (_, coef), sub in zip(ordered, combo) for n, a in sub]

    def _plan_specs(self, target: str) -> list[tuple[list[tuple[str, int]], Fraction, Fraction, Fraction]]:
        cache = getattr(self, "_plan_cache", None)
        if cache is None:
            cache = self._plan_cache = {}
        specs = cache.get(target)
        if specs is None:
            specs = []
            for plan in itertools.islice(self._plans(target), 40):
                per_unit = [amount for _, amount in plan]
                # Smallest batch for which every addition is a whole number of units.
                batch = Fraction(math.lcm(*(a.denominator for a in per_unit)),
                                 math.gcd(*(a.numerator for a in per_unit)))
                unit_sum = sum(per_unit, Fraction(0))
                plan_base = [(name, int(amount * batch)) for name, amount in plan]
                specs.append((plan_base, batch, unit_sum, batch * unit_sum))
            cache[target] = specs
        return specs

    def solve(self, target: str, capacity: int, *, cancel=None) -> dict | None:
        """Largest clean batch of `target` whose fullest moment fits in `capacity`, or None."""
        best = None
        cap_100 = capacity * 100
        for plan_base, batch, unit_sum, batch_sum in self._plan_specs(target):
            for steps in range(math.floor(capacity / batch_sum), 0, -1):
                if cancel is not None and cancel():
                    return _CANCELLED
                input_amt = steps * batch_sum
                if best and input_amt <= best["input"]:
                    break
                # Check the presses one by one, as they will really land in the beaker.
                pressed_100 = [(name, b100) for name, amt in plan_base for b100 in _clicks_100(amt * steps)]
                beaker, peak, hazard = self._simulate_fast(
                    pressed_100, max_peak_100=cap_100, stop_on_hazard=True, target_only=target
                )
                if peak <= capacity and not hazard and len(beaker) == 1 and target in beaker:
                    adds = [(name, amt * steps) for name, amt in plan_base]
                    best = {"adds": adds, "yield": beaker[target], "peak": peak, "input": input_amt}
                    break
        return self._rounded(target, capacity, best) if best else None

    def at_least(self, target: str, amount: int, capacity: int) -> dict | None:
        """The smallest clean batch that makes `amount` or more, in fives unless that takes a quarter more."""
        found: dict[int, tuple[Fraction, dict]] = {}
        for plan_base, _, _, batch_sum in self._plan_specs(target):
            for steps in range(1, math.floor(capacity / batch_sum) + 1):
                used = steps * batch_sum
                if all(pace in found and found[pace][0] <= used for pace in (1, 5)):
                    break
                adds = [(name, amt * steps) for name, amt in plan_base]
                pace = 5 if all(amt % 5 == 0 for _, amt in adds) else 1
                if pace == 1 and 1 in found and found[1][0] <= used:
                    continue
                beaker, peak, hazard = self.simulate([(name, Fraction(b)) for name, b in presses(adds)])
                if peak > capacity or hazard or set(beaker) != {target} or beaker[target] < amount:
                    continue
                made = used, {"adds": adds, "yield": beaker[target], "peak": peak}
                for fits in (1, pace):
                    if fits not in found or used < found[fits][0]:
                        found[fits] = made
        if 5 in found and found[5][0] * 4 <= found[1][0] * 5:
            return found[5][1]
        return found[1][1] if 1 in found else None

    def _rounded(self, target: str, capacity: int, best: dict) -> dict:
        """The largest batch dispensed in fives, unless that wastes over a quarter of the largest batch."""
        least = best.pop("input") * 3 / 4
        found = None
        for plan_base, _, _, batch_sum in self._plan_specs(target):
            for steps in range(math.floor(capacity / batch_sum), 0, -1):
                if steps * batch_sum < (found[0] if found else least):
                    break
                adds = [(name, amt * steps) for name, amt in plan_base]
                if any(amt % 5 for _, amt in adds):
                    continue
                beaker, peak, hazard = self.simulate([(name, Fraction(b)) for name, b in presses(adds)])
                if peak <= capacity and not hazard and set(beaker) == {target}:
                    if not found or steps * batch_sum > found[0]:
                        found = steps * batch_sum, {"adds": adds, "yield": beaker[target], "peak": peak}
                    break
        return found[1] if found else best

    def craftable(self) -> list[str]:
        if getattr(self, "_cached_craftable", None) is not None and len(self.reactions) == getattr(self, "_cached_rx_len", -1):
            return list(self._cached_craftable)
        products = {p for r in self.reactions for p in r["products"]} - self.base
        return sorted(p for p in products if self.solve(p, 100))
