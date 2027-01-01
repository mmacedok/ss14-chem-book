"""Starlight's entity prototypes, put together the way the game does: parents first, then the partials."""
from __future__ import annotations

from collections import defaultdict
from pathlib import Path

import chem


def _merge(base: dict, overlay: dict) -> dict:
    """Merges an inherited component with a child or partial overlay."""
    merged = dict(base)
    for key, val in overlay.items():
        if key == "solution" and isinstance(val, dict) and isinstance(merged.get("solution"), dict):
            merged["solution"] = dict(merged["solution"]) | val
        elif key == "solutions" and isinstance(val, dict) and isinstance(merged.get("solutions"), dict):
            sols = dict(merged["solutions"])
            for name, sol in val.items():
                sols[name] = dict(sols[name]) | sol if isinstance(sol, dict) and isinstance(sols.get(name), dict) else sol
            merged["solutions"] = sols
        else:
            merged[key] = val
    return merged


def ids(raw) -> list[str]:
    if isinstance(raw, str):
        return [raw]
    if isinstance(raw, dict) and raw.get("!type") == "CreateVariants":
        return [x for x in raw.get("values") or () if isinstance(x, str)]
    return []


class Entities:
    def __init__(self, resources: Path):
        yaml, loader = chem._yaml()
        self.root = resources / "Prototypes"
        self.docs: dict[str, tuple[Path, dict]] = {}
        self.partials: dict[str, list[dict]] = defaultdict(list)
        self.memo: dict[str, dict] = {}
        for path in chem._walk_files(self.root, ".yml"):
            raw = path.read_bytes()
            if b"- type: entity" not in raw and b"PartialOnly" not in raw:
                continue
            for doc in yaml.load(raw.decode("utf-8-sig"), Loader=loader) or []:
                if not isinstance(doc, dict):
                    continue
                for eid in ids(doc.get("id")):
                    if doc.get("type") == "entity":
                        self.docs[eid] = (path, doc)
                    elif doc.get("type") == "partial entity":
                        self.partials[eid].append(doc)

    def parents(self, eid: str) -> list[str]:
        parents = self.docs[eid][1].get("parent") or []
        return [parents] if isinstance(parents, str) else parents

    def parts(self, eid: str, seen: frozenset[str] = frozenset()) -> dict:
        """The entity's components by type."""
        if eid in self.memo:
            return self.memo[eid]
        if eid in seen or eid not in self.docs:
            return {}
        comps: dict[str, dict] = {}
        # In RobustToolbox, earlier entries in `parent: [A, B]` take precedence over later ones.
        for parent in reversed(self.parents(eid)):
            for kind, comp in self.parts(parent, seen | {eid}).items():
                comps[kind] = _merge(comps[kind], comp) if kind in comps else dict(comp)
        own = list(self.docs[eid][1].get("components") or ())
        for partial in self.partials.get(eid, ()):
            own.extend(partial.get("components") or ())
        for comp in own:
            kind = comp.get("type") if isinstance(comp, dict) else None
            if not kind:
                continue
            if comp.get("!type") == "Remove":
                comps.pop(kind, None)
            else:
                comps[kind] = _merge(comps[kind], comp) if kind in comps else dict(comp)
        self.memo[eid] = comps
        return comps

    def field(self, eid: str, name: str, seen: frozenset[str] = frozenset()):
        """The entity's own name or description, or the one it inherits."""
        if eid in seen or eid not in self.docs:
            return None
        for doc in (*self.partials.get(eid, ()), self.docs[eid][1]):
            if doc.get(name) is not None:
                return doc[name]
        for parent in self.parents(eid):
            value = self.field(parent, name, seen | {eid})
            if value is not None:
                return value
        return None
