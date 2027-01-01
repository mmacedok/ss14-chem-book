/** Computes RPLD charge costs, parts breakdown, inputs, and simulated outputs for a saved build. */
import { entities, machines, maxCharges, reagents, recipes, vesselKinds, type Recipe } from "./data.ts";
import { World } from "./world.ts";

export interface BuildSummary {
  charges: number;
  rplds: number;
  maxCharges: number;
  width: number;
  height: number;
  pieces: number;
  machines: number;
  ducts: number;
  /** [displayName, count, costEach] */
  parts: [string, number, number][];
  /** Reagent IDs produced by the build */
  makes: string[];
  /** [reagentId, units] starting contents that must be poured in by hand */
  inputs: [string, number][];
  /** Reagent IDs synthesized by enabled synthesizers */
  synths: string[];
  /** True when the headless simulation produced output in a dispenser/output/pill press/tank */
  verified: boolean;
}

const BY_HAND = new Set(machines.map((m) => m.id));

const INPUT_PROTOS = new Set([
  "PlumbingInput",
  "PlumbingTank",
  "PlumbingBuffer",
  "PlumbingDrain",
  "PlumbingDisposal",
]);

function recipeForProto(proto: string): Recipe | undefined {
  const base = proto.replace(/Alt\d$/, "");
  return recipes.find((r) => r.prototype === proto || r.mirrorPrototype === proto || r.prototype === base);
}

function partName(proto: string, recipe?: Recipe): string {
  const base = recipe ? recipe.prototype : proto.replace(/Alt\d$/, "");
  const shape = /^PlumbingDuct(Straight|Bend|TJunction|Fourway)$/.exec(base)?.[1];
  const name = entities[base]?.name ?? proto;
  return shape ? `${name} (${shape === "TJunction" ? "T" : shape.toLowerCase()})` : name;
}

function isDuctProto(proto: string): boolean {
  return entities[proto]?.comps.Tag?.tags?.includes("PlumbingDuct") ?? false;
}

function addVol(map: Map<string, number>, id: string, amount: number): void {
  if (amount > 0 && reagents[id]) map.set(id, (map.get(id) ?? 0) + amount);
}

export function summarize(build: object[], simSeconds = 90): BuildSummary {
  const valid = (build as any[]).filter(
    (s) => s && typeof s.p === "string" && entities[s.p] && Number.isInteger(s.x) && Number.isInteger(s.y),
  );
  if (!valid.length) {
    return {
      charges: 0, rplds: 0, maxCharges, width: 0, height: 0, pieces: 0, machines: 0, ducts: 0,
      parts: [], makes: [], inputs: [], synths: [], verified: false,
    };
  }

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  let charges = 0, built = 0, ducts = 0;
  const partMap = new Map<string, { count: number; cost: number; isDuct: boolean }>();
  const synthSet = new Set<string>();
  const inputCents = new Map<string, number>();
  const reactorTargets = new Set<string>();

  for (const s of valid) {
    minX = Math.min(minX, s.x);
    maxX = Math.max(maxX, s.x);
    minY = Math.min(minY, s.y);
    maxY = Math.max(maxY, s.y);

    const recipe = recipeForProto(s.p);
    // The RPLD doesn't make these, and beakers on the floor are no part of the build.
    const loose = vesselKinds.has(s.p);
    const cost = BY_HAND.has(s.p) || loose ? 0 : recipe?.cost ?? 1;
    charges += cost;

    const duct = isDuctProto(s.p);
    if (duct) ducts++;
    else if (!loose) built++;

    const label = partName(s.p, recipe);
    const prev = partMap.get(label);
    if (prev) prev.count++;
    else partMap.set(label, { count: 1, cost, isDuct: duct });

    if (s.sy?.on !== false && typeof s.sy?.id === "string" && reagents[s.sy.id]) {
      synthSet.add(s.sy.id);
    }
    if (Array.isArray(s.re?.ids)) {
      for (const pair of s.re.ids) {
        if (Array.isArray(pair) && typeof pair[0] === "string") reactorTargets.add(pair[0]);
      }
    }
    const inside = Object.values(s.v ?? {}).map((v: any) => v?.s);
    if (inside.length || (INPUT_PROTOS.has(s.p) && s.s && typeof s.s === "object")) {
      for (const sol of [...inside, ...(INPUT_PROTOS.has(s.p) ? Object.values(s.s ?? {}) : [])] as any[]) {
        if (!Array.isArray(sol?.contents)) continue;
        for (const pair of sol.contents) {
          if (Array.isArray(pair) && typeof pair[0] === "string" && Number.isFinite(pair[1])) {
            addVol(inputCents, pair[0], pair[1]);
          }
        }
      }
    }
  }

  const parts: [string, number, number][] = [...partMap.entries()]
    .sort((a, b) => Number(a[1].isDuct) - Number(b[1].isDuct) || b[1].count - a[1].count || a[0].localeCompare(b[0]))
    .map(([name, info]) => [name, info.count, info.cost]);

  const synths = [...synthSet].sort((a, b) => reagents[a].name.localeCompare(reagents[b].name));
  const inputs: [string, number][] = [...inputCents.entries()]
    .sort((a, b) => b[1] - a[1] || reagents[a[0]].name.localeCompare(reagents[b[0]].name))
    .map(([id, cents]) => [id, Math.round(cents) / 100]);

  // Headless simulation to detect real outputs.
  const pad = 4;
  const world = new World({ left: minX - pad, right: maxX + pad, bottom: minY - pad, top: maxY + pad });
  const reactedProducts = new Map<string, number>();
  const pressedOutputs = new Map<string, number>();
  world.trace = (step) => {
    if (step.kind === "reacted") {
      for (const prod of step.reaction.products) {
        addVol(reactedProducts, prod.id, prod.amount * (step.units / 100));
      }
    } else if (step.kind === "pressed") {
      for (const q of step.contents) addVol(pressedOutputs, q.id, q.amount);
    }
  };
  world.load(valid);
  world.run(simSeconds);

  const primary = new Map<string, number>();
  const secondary = new Map<string, number>();
  for (const entity of world.entities.values()) {
    if (entity.proto === "PlumbingSmartDispenser") {
      for (const q of entity.solution("fridge").contents) addVol(primary, q.id, q.amount);
    } else if (entity.proto === "PlumbingOutput") {
      const solName = entity.def.comps.PlumbingOutput?.solutionName ?? "output";
      for (const q of entity.solution(solName).contents) addVol(primary, q.id, q.amount);
    } else if (entity.press) {
      for (const pill of entity.press.made) {
        for (const q of pill.contents.contents) addVol(primary, q.id, q.amount);
      }
    } else if (entity.master) {
      for (const q of entity.solution("buffer").contents) addVol(primary, q.id, q.amount);
    } else if (entity.proto === "PlumbingTank" || entity.proto === "PlumbingBuffer") {
      const sol = entity.solutions.values().next().value;
      if (sol) {
        for (const q of sol.contents) {
          if (!inputCents.has(q.id) || reactedProducts.has(q.id)) addVol(secondary, q.id, q.amount);
        }
      }
    }
  }
  for (const [id, amt] of pressedOutputs) addVol(primary, id, amt);

  const sortByVol = (map: Map<string, number>): string[] =>
    [...map.entries()]
      .sort((a, b) => b[1] - a[1] || reagents[a[0]].name.localeCompare(reagents[b[0]].name))
      .map(([id]) => id);

  let makes: string[];
  let verified = false;
  if (primary.size > 0) {
    makes = sortByVol(primary);
    verified = true;
  } else if (secondary.size > 0) {
    makes = sortByVol(secondary);
    verified = reactedProducts.size > 0;
  } else if (reactedProducts.size > 0) {
    const finalProducts = new Map([...reactedProducts.entries()].filter(([id]) => !reactorTargets.has(id)));
    makes = sortByVol(finalProducts.size > 0 ? finalProducts : reactedProducts);
  } else {
    makes = synths;
  }

  return {
    charges,
    rplds: charges ? Math.ceil(charges / maxCharges) : 0,
    maxCharges,
    width: maxX - minX + 1,
    height: maxY - minY + 1,
    pieces: valid.length,
    machines: built,
    ducts,
    parts,
    makes,
    inputs,
    synths,
    verified,
  };
}
