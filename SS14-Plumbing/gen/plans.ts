/**
 * Works out how to make each chemical with plumbing, for SS14 Chem Solver: which reactors, what to ask for in each,
 * what has to be brought by hand and the smallest build. Then the same for every group of the medicines people make most.
 * Every plan is built and run in the engine, and only the ones that work are written.
 *
 * Usage: python gen/plans.py recipes.json folder, which also draws the builds.
 * recipes.json is { targets: [reagent], made: { reagent: reaction id, or null when it has to be found } }.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { entities, reactions, type Effect, type Reaction } from "../src/engine/data.ts";
import { fromDouble, fromInt } from "../src/engine/fixed.ts";
import { linksOf } from "../src/engine/links.ts";
import { E, N, parseDir, rotate, S, W } from "../src/engine/nodes.ts";
import { fullyReact } from "../src/engine/reactions.ts";
import { Solution } from "../src/engine/solution.ts";
import { World } from "../src/engine/world.ts";
import { depthOf, layersOf } from "../src/ui/looks.ts";
import { shapes, type Shape } from "./shapes.ts";

const ROOM = 293.15;
const CHAMBER = 120;
/**
 * How far above the needed heat to try. Never right at it: the reactor stops heating within half a degree, and a hair
 * under the minimum nothing reacts. Mixes that cool down as they react need more.
 */
const EXTRA_HEAT = [5, 10, 20, 30, 50, 80];
const PATIENCE = 1200;
/** The game serves machines in no fixed order, so a build has to work every time it is run. */
const RUNS = 10;
const GROUP_RUNS = 3;
/** The medicines that can be picked together. */
const MEDICINES = ["Bicaridine", "Lacerinol", "Puncturase", "Bruizine", "Dermaline", "Leporazine", "Insuzine", "Pyrazine", "DexalinPlus", "Inaprovaline", "Dylovene", "Tricordrazine"];
const FILTER_HOLDS = 10; // Chemicals an inline filter can be set to.
const SYNTHESIZED = new Set(Object.keys((entities.PlumbingSynthesizer.comps.PlumbingSynthesizer as any).generatableReagents));

interface Reactor { makes: string; gives: number; kelvin: number | null; needs: [string, number][]; keeps: [string, number][]; also: [string, number][]; effects: string[] }
interface Plan { reactors: Reactor[]; synthesizers: string[]; byHand: string[] }

const { targets, made } = JSON.parse(readFileSync(process.argv[2], "utf8")) as { targets: string[]; made: Record<string, string | null> };
const byId = new Map(reactions.map((r) => [r.id, r]));

/** The reaction that makes a reagent in a reactor. Reactors don't stir, shake or spin. */
function reactionOf(id: string): Reaction | null {
  if (SYNTHESIZED.has(id) || !made[id]) return null;
  const reaction = byId.get(made[id]!)!;
  return reaction.mixer ? null : reaction;
}
const amountIn = (r: Reaction, id: string): number => r.products.find((p) => p.id === id)!.amount / 100;

/** Everything on the way to a reagent that a reactor could make, ingredients first. */
function steps(target: string, seen = new Set<string>()): string[] {
  const reaction = reactionOf(target);
  if (!reaction || seen.has(target)) return [];
  seen.add(target);
  return [...reaction.reactants.flatMap(({ id }) => steps(id, seen)), target];
}

/** One reactor that starts from what is outside it: raw chemicals and whatever `apart` reactors make. */
function reactorFor(target: string, apart: Set<string>): Reactor | null {
  const needs = new Map<string, number>();
  const keeps = new Map<string, number>();
  const used: Reaction[] = [];
  const expand = (id: string, units: number, path: string[]): boolean => {
    const reaction = (id === target || !apart.has(id)) ? reactionOf(id) : null;
    if (!reaction) return !!needs.set(id, (needs.get(id) ?? 0) + units);
    if (path.includes(id)) return false;
    used.push(reaction);
    const times = units / amountIn(reaction, id);
    return reaction.reactants.every(({ id: part, amount, catalyst }) => {
      if (!catalyst) return expand(part, (amount / 100) * times, [...path, id]);
      if (reactionOf(part) && !apart.has(part)) return false;
      keeps.set(part, Math.max(keeps.get(part) ?? 0, reaction.quantized ? amount / 100 : 1));
      return true;
    });
  };
  const final = reactionOf(target);
  if (!final || !expand(target, 1, [])) return null;
  const total = [...needs.values()].reduce((a, b) => a + b, 0);
  const kept = [...keeps.values()].reduce((a, b) => a + b, 0);
  const grown = final.products.reduce((sum, p) => sum + p.amount / 100, 0) / amountIn(final, target);
  const limit = Math.min((CHAMBER - kept) / total, CHAMBER / grown);
  // Amounts are whole when they can be. The reactor also takes hundredths.
  const batches = (parts: number): number[] => Array.from({ length: Math.floor(limit * 4 + 1e-6) }, (_, i) => (i + 1) / 4)
    .filter((give) => [...needs.values()].every((a) => Math.abs(a * give * parts - Math.round(a * give * parts)) < 1e-6)).reverse();
  const units = batches(1);
  const sizes = units.length ? units : batches(100);
  const fives = sizes.filter((give) => give >= sizes[0] * 0.6 && [...needs.values()].every((a) => Math.round(a * give) % 5 === 0));

  const floor = Math.max(ROOM, ...used.map((r) => r.minTemp));
  const ceiling = Math.min(...used.map((r) => r.maxTemp ?? Infinity));
  // Reactors cool as well as they heat.
  const heats = ceiling < ROOM ? [ceiling - 5] : [...new Set([floor, ...used.map((r) => r.minTemp)])].filter((t) => t >= floor)
    .flatMap((t) => (t === ROOM ? [ROOM, 300, 320, 350] : EXTRA_HEAT.map((extra) => Math.ceil(t) + extra))).filter((t) => t <= ceiling);
  for (const give of [...fives, ...sizes]) {
    for (const kelvin of heats) {
      const chamber = new Solution(fromInt(CHAMBER));
      const asked = new Map<string, number>();
      for (const [id, a] of needs) asked.set(id, Math.round(a * give * 100) / 100);
      for (const [id, a] of keeps) asked.set(id, (asked.get(id) ?? 0) + a);
      for (const [id, a] of asked) chamber.add(id, fromDouble(a));
      chamber.temperature = Math.fround(kelvin);
      const effects = new Set<string>();
      fullyReact(chamber, { effect: (e: Effect) => effects.add(e["!type"]), reacted() {} });
      const left = chamber.contents.filter((q) => q.id !== target && !(keeps.has(q.id) && q.amount === fromInt(keeps.get(q.id)!)));
      const side = left.filter((q) => final.products.some((p) => p.id === q.id) && !asked.has(q.id));
      if (left.length !== side.length || chamber.amountOf(target) !== Math.round(give * 100)) continue;
      return { makes: target, gives: give, kelvin: kelvin === ROOM ? null : kelvin, needs: [...asked], keeps: [...keeps], also: side.map((q) => [q.id, q.amount / 100]), effects: [...effects] };
    }
  }
  return null;
}

function* subsets(items: string[], size: number, from = 0): Generator<string[]> {
  if (!size) return void (yield []);
  for (let i = from; i <= items.length - size; i++) for (const rest of subsets(items, size - 1, i + 1)) yield [items[i], ...rest];
}

/** The fewest reactors that work. Among equals, the one that gives most at a time. */
function* planFor(target: string): Generator<Plan> {
  const between = steps(target).slice(0, -1);
  for (let size = 0; size <= between.length; size++) {
    const found: Plan[] = [];
    for (const apart of subsets(between, size)) {
      const reactors = [...apart, target].map((id) => reactorFor(id, new Set(apart)));
      if (reactors.some((r) => !r)) continue;
      const wanted = new Set(reactors.flatMap((r) => r!.needs.map(([id]) => id)));
      if (!apart.every((id) => wanted.has(id))) continue;
      const outside = [...wanted].filter((id) => !apart.includes(id));
      found.push({ reactors: reactors as Reactor[], synthesizers: outside.filter((id) => SYNTHESIZED.has(id)), byHand: outside.filter((id) => !SYNTHESIZED.has(id)) });
    }
    yield* found.sort((a, b) => b.reactors.at(-1)!.gives - a.reactors.at(-1)!.gives);
  }
}

/** Every way to make a medicine in one reactor, the ones that need fewer other reactors first. */
const waysTo = new Map<string, { uses: string[]; reactor: Reactor }[]>();
function ways(id: string): { uses: string[]; reactor: Reactor }[] {
  let found = waysTo.get(id);
  if (!found) {
    const before = steps(id).slice(0, -1);
    found = [];
    for (let size = 0; size <= before.length; size++) for (const uses of subsets(before, size)) {
      const reactor = reactorFor(id, new Set(uses));
      if (reactor && uses.every((part) => reactor.needs.some(([need]) => need === part))) found.push({ uses, reactor });
    }
    waysTo.set(id, found);
  }
  return found;
}

/** A plan for several medicines at once, with the fewest reactors. */
function* planForAll(targets: string[]): Generator<Plan> {
  const order = [...targets.reduce((seen, id) => (steps(id, seen), seen), new Set<string>())];
  const between = order.filter((id) => !targets.includes(id) && reactionOf(id));
  for (let size = 0; size <= between.length; size++) for (const extra of subsets(between, size)) {
    const made = [...targets, ...extra];
    const picked = made.map((id) => ways(id).find(({ uses }) => uses.every((part) => made.includes(part))));
    if (picked.some((way) => !way)) continue;
    const used = new Set(picked.flatMap((way) => way!.uses));
    if (!extra.every((id) => used.has(id))) continue;
    // Each after the ones that make its ingredients.
    const reactors: Reactor[] = [];
    while (reactors.length < made.length) {
      const next = picked.find((way) => !reactors.includes(way!.reactor) && way!.uses.every((part) => reactors.some((r) => r.makes === part)));
      if (!next) break;
      reactors.push(next.reactor);
    }
    if (reactors.length < made.length) continue;
    const outside = [...new Set(reactors.flatMap((r) => r.needs.map(([id]) => id)))].filter((id) => !made.includes(id));
    yield { reactors, synthesizers: outside.filter((id) => SYNTHESIZED.has(id)), byHand: outside.filter((id) => !SYNTHESIZED.has(id)) };
  }
}

/** Reactors that need nothing from each other can empty straight into the dispenser. Any other build is a loop with a filter. */
const shapeOf = ({ synthesizers, byHand, reactors }: Plan): Shape =>
  [synthesizers.length, byHand.length, reactors.length, reactors.some((r) => reactors.some((other) => other.needs.some(([id]) => id === r.makes)))];

const ORDER = ["PlumbingSynthesizer", "PlumbingInput", "PlumbingReactor", "PlumbingInlineFilter", "PlumbingSmartDispenser"];
/** The machines of a build in the order the page numbers them, each kind from the top left. */
const machinesOf = <T extends { p: string; x: number; y: number }>(pieces: T[]): T[] =>
  ORDER.flatMap((proto) => pieces.filter((e) => e.p === proto).sort((a, b) => b.y - a.y || a.x - b.x));

function build(plan: Plan, targets: string[]): World {
  const pieces = shapes.get(shapeOf(plan));
  const settings = [...plan.synthesizers.map((id) => ({ sy: { on: true, id } })), ...plan.byHand.map(() => ({})),
    ...plan.reactors.map((r) => ({ re: { on: true, t: r.kelvin ?? ROOM, ids: r.needs.map(([id, u]) => [id, fromDouble(u)]) } })),
    { f: { on: true, ids: targets } }];
  const numbered = machinesOf(pieces);
  const world = new World({ left: -30, right: 60, bottom: -20, top: 20 });
  world.load(pieces.map((piece) => {
    const number = numbered.indexOf(piece);
    return number < 0 || piece.p === "PlumbingSmartDispenser" ? piece : { ...piece, ...settings[number] };
  }));
  return world;
}

/** Runs a plan with its inputs kept filled. Returns the seconds until it has delivered 60u of each target. */
function run(plan: Plan, targets: string[]): number | null {
  const world = build(plan, targets);
  const machines = machinesOf([...world.entities.values()].map((e) => ({ p: e.proto, x: e.x, y: e.y, solution: (id: string) => e.solution(id) })));
  const inputs = machines.filter((e) => e.p === "PlumbingInput").map((e) => e.solution("input"));
  const fridge = machines.at(-1)!.solution("fridge");
  for (let second = 0; second < PATIENCE; second++) {
    inputs.forEach((held, i) => held.add(plan.byHand[i], held.available));
    world.run(1);
    if (fridge.contents.some((q) => !targets.includes(q.id))) return null;
    if (targets.every((id) => fridge.amountOf(id) >= fromInt(60))) return second + 1;
  }
  return null;
}

/** The first plan that works every time, with the seconds the slowest run took. */
function firstThatWorks(plans: Generator<Plan>, targets: string[], runs: number): Plan & { seconds: number } | null {
  let tries = 0;
  for (const plan of plans) {
    const times: (number | null)[] = [];
    while (times.length < runs && !times.includes(null)) times.push(run(plan, targets));
    if (!times.includes(null)) return { ...plan, seconds: Math.max(...(times as number[])) };
    if (++tries === 8) return null;
  }
  return null;
}

/** Machines that don't let anything through from one side to the other: what comes out is not what went in. */
const ONE_WAY = new Set(["PlumbingReactor", "PlumbingInlineFilter"]);

/** The sprites of a build, bottom to top, its pipe ends (what goes through and whether they are joined), and where its machines are, in the order the page lists them. Pixels, y down. */
function picture(plan: Plan, targets: string[]) {
  const world = build(plan, targets);
  world.run(1);
  const all = [...world.entities.values()].sort((a, b) => depthOf(a.proto) - depthOf(b.proto));
  const right = Math.max(...all.map((e) => e.x)), top = Math.max(...all.map((e) => e.y)), bottom = Math.min(...all.map((e) => e.y));
  return {
    size: [right + 1, top - bottom + 1],
    pieces: shapes.get(shapeOf(plan)).map(({ p, x, y, r }) => [p, x, y, r]),
    sprites: all.flatMap((e) => layersOf(e, true).map(({ sprite, dir, dx, dy, color }) => ({ sprite, dir, x: e.x * 32 + dx, y: (top - e.y) * 32 + dy, color }))),
    ends: all.flatMap((e) => {
      const joined = linksOf(e).map(({ dir }) => dir);
      return entities[e.proto].nodes.flatMap(({ name, dir }) => [N, E, S, W].filter((side) => rotate(parseDir(dir), e.turns) & side)
        .map((side) => ({ x: e.x, y: top - e.y, dir: side, way: /inlet/.test(name) ? "in" : ONE_WAY.has(e.proto) ? "out" : "both", joined: joined.includes(side) })));
    }),
    machines: machinesOf(all.map((e) => ({ p: e.proto, x: e.x, y: e.y }))).map((e) => [e.x, top - e.y]),
  };
}

const groups = Array.from({ length: 2 ** MEDICINES.length }, (_, mask) => MEDICINES.filter((_, i) => mask & (1 << i)))
  .filter((group) => group.length > 1 && group.length <= FILTER_HOLDS);
// Every shape that may be asked for, all worked out at once.
await shapes.prepare([...targets.map((id) => [...planFor(id)].slice(0, 8)), ...groups.map((group) => [...planForAll(group)].slice(0, 1))].flat().map(shapeOf));

const plans: Record<string, Plan & { seconds: number }> = {};
const pictures: Record<string, ReturnType<typeof picture>> = {};
const draw = (plan: Plan, made: string[]) => { pictures[shapeOf(plan).map(Number).join("-")] ??= picture(plan, made); };
const failed: string[] = [];
for (const target of targets) {
  const plan = firstThatWorks(planFor(target), [target], RUNS);
  if (plan) {
    plans[target] = plan;
    draw(plan, [target]);
  } else failed.push(target);
}
console.log(`${Object.keys(plans).length} of ${targets.length} chemicals. Not possible: ${failed.join(", ") || "none"}`);

/** Groups share reactors, so each is written once. Keys have a bit for each medicine. */
const reactors: Reactor[] = [];
const grouped: Record<number, { reactors: number[]; synthesizers: string[]; byHand: string[]; seconds: number }> = {};
const failedGroups: string[] = [];
for (const group of groups) {
  const plan = firstThatWorks(planForAll(group), group, GROUP_RUNS);
  if (!plan) {
    failedGroups.push(group.join("+"));
    continue;
  }
  draw(plan, group);
  const numbers = plan.reactors.map((r) => (reactors.includes(r) ? reactors.indexOf(r) : reactors.push(r) - 1));
  grouped[group.reduce((mask, id) => mask | (1 << MEDICINES.indexOf(id)), 0)] = { ...plan, reactors: numbers };
}
console.log(`${Object.keys(grouped).length} of ${groups.length} groups. Not possible: ${failedGroups.slice(0, 20).join(", ") || "none"}`);
writeFileSync(process.argv[3], `${JSON.stringify({ plans, groups: { medicines: MEDICINES, reactors, builds: grouped }, pictures })}\n`);
