/**
 * Builds the layouts that both the real server and this engine run. `node test/golden/scenarios.ts out.json`
 * Most are random: pieces placed with the RPLD's own rules, random contents and random settings.
 */
import { writeFileSync } from "node:fs";
import { recipes } from "../../src/engine/data.ts";
import type { Entity } from "../../src/engine/entity.ts";
import { fromInt } from "../../src/engine/fixed.ts";
import { MODES, Rpld, type Mode } from "../../src/engine/rpld.ts";
import { Solution } from "../../src/engine/solution.ts";
import { World } from "../../src/engine/world.ts";

/** Something poured on the floor just before a tick */
export interface Spill { tick: number; x: number; y: number; temperature: number; contents: [string, number][] }
export interface Scenario { name: string; powered: boolean; ticks: number; entities: object[]; spills?: Spill[] }
/** The recorder lays this much plating. */
export const FLOOR = { left: -2, right: 13, bottom: -2, top: 13 };

/** Nothing here explodes, burns or foams when mixed. */
const REAGENTS = [
  "Iron", "Carbon", "Copper", "Oxygen", "Sugar", "Silicon", "Nitrogen", "Chlorine", "Water", "Inaprovaline",
  "Bicaridine", "Dylovene", "Kelotane", "Radium", "Lithium",
];
/** Some of these dry, and some settle before the rest of a spill. */
const SPILLED = [...REAGENTS, "Water", "Water", "Ice", "Holywater", "SpaceLube", "Syrup", "Slime", "Beer", "Coffee", "Blood"];
const seeded = (seed: number) => () => (seed = (seed * 48271) % 2147483647) / 2147483647;

function place(world: World, gun: Rpld, id: string, x: number, y: number, turns: number, mode: Mode): Entity | null {
  gun.recipe = recipes.find((r) => r.id === `PlumbingRpld${id}`)!;
  gun.turns = turns;
  gun.mode = mode;
  const outcome = gun.use(world, x, y, gun.layerFor(0, 0), null);
  return outcome.ok ? outcome.run() : null;
}

function randomScenario(seed: number): Scenario {
  const random = seeded(seed * 7919 + 13);
  const int = (n: number) => Math.floor(random() * n);
  const pick = <T>(list: readonly T[]): T => list[int(list.length)];
  const some = (most: number) => new Set(Array.from({ length: 1 + int(most) }, () => pick(REAGENTS)));
  const world = new World(FLOOR, random);
  const gun = new Rpld();
  gun.unlimited = true;
  const size = 3 + int(4);
  const ducts = recipes.filter((r) => r.hasLayers).map((r) => r.id);
  const machines = recipes.filter((r) => !r.hasLayers && r.mode !== "Deconstruct" && r.id !== "PlumbingRpldDrain").map((r) => r.id);
  for (let i = 0; i < size * size * 1.6; i++) {
    const id = pick(random() < 0.5 ? ducts : machines).replace("PlumbingRpld", "");
    const mode = random() < 0.7 ? "primary" : pick(MODES.slice(0, 3));
    gun.mirrored = random() < 0.5;
    place(world, gun, id, int(size), int(size), int(4), mode);
  }
  for (const e of world.entities.values()) {
    for (const [name, solution] of e.solutions) {
      if (name === "fridge" || random() < 0.45) continue;
      for (const id of some(4)) solution.add(id, Math.min(solution.available, 1 + int(fromInt(60))));
      if (random() < 0.3) solution.temperature = Math.fround(250 + int(200));
    }
    const filter = e.filter ?? e.inline;
    if (filter) {
      filter.enabled = random() < 0.85;
      filter.reagents = some(5);
    }
    if (e.reactor) {
      e.reactor.enabled = random() < 0.95;
      if (random() < 0.4) world.setReactorTemperature(e, 280 + int(150));
      const recipe = pick([["Oxygen", "Carbon", "Sugar"], ["Inaprovaline", "Carbon"], ["Silicon", "Carbon"], [...some(3)]]);
      for (const id of recipe) world.setReactorTarget(e, id, fromInt(1 + int(40)));
    }
    if (e.synth) {
      e.synth.enabled = random() < 0.95;
      e.synth.selected = random() < 0.9 ? pick(["Iron", "Carbon", "Copper", "Oxygen", "Sugar", "Silicon"]) : null;
    }
    if (e.press) {
      e.press.dosage = 1 + int(20);
      e.press.mixing = random() < 0.5;
      world.setMixRatio(e, pick(["east", "west"]), int(101));
    }
  }
  return { name: `random ${seed}`, powered: random() < 0.8, ticks: 61 * 12, entities: world.save() };
}

function medicineLine(): Scenario {
  const world = new World(FLOOR, seeded(5));
  const gun = new Rpld();
  gun.unlimited = true;
  const at = (id: string, x: number, y: number, turns = 0) => place(world, gun, id, x, y, turns, "primary")!;
  for (const [i, id] of ["Oxygen", "Carbon", "Sugar"].entries()) {
    at("Synthesizer", i * 2, 5).synth!.selected = id;
    at(i === 1 ? "DuctFourway" : i === 0 ? "DuctBend" : "DuctBend", i * 2, 4, i === 0 ? 2 : 0);
  }
  at("DuctStraight", 1, 4, 1);
  at("DuctStraight", 3, 4, 1);
  const reactor = at("Reactor", 2, 3);
  for (const id of ["Oxygen", "Carbon", "Sugar"]) world.setReactorTarget(reactor, id, fromInt(20));
  at("DuctStraight", 2, 2);
  at("PillPress", 2, 1).press!.dosage = 15;
  return { name: "inaprovaline pills", powered: true, ticks: 61 * 60, entities: world.save() };
}

export function pourOut(world: World, { x, y, temperature, contents }: Spill): void {
  const solution = new Solution();
  for (const [id, amount] of contents) solution.add(id, amount);
  solution.temperature = temperature;
  world.puddles.spill(x, y, solution);
}

/** Liquid that runs over, dries, settles, reacts and gets drunk by drains, some of it against the edge of the floor. */
function puddleScenario(seed: number): Scenario {
  const random = seeded(seed * 6151 + 29);
  const int = (n: number) => Math.floor(random() * n);
  const world = new World(FLOOR, random);
  const gun = new Rpld();
  gun.unlimited = true;
  const [left, bottom] = [int(12) - 2, int(12) - 2];
  const spot = () => [left + int(4), bottom + int(4)] as const;
  for (let i = int(4); i > 0; i--) place(world, gun, "Drain", ...spot(), int(4), "primary");
  const wet = random() < 0.4;
  const spills: Spill[] = [];
  for (let i = 1 + int(5); i > 0; i--) {
    const [x, y] = spot();
    const most = random() < 0.2 ? 3000 : random() < 0.5 ? 200 : 30;
    const contents = new Map<string, number>();
    for (let n = 1 + int(4); n > 0; n--) contents.set(random() < (wet ? 0.8 : 0.2) ? "Water" : SPILLED[int(SPILLED.length)], 1 + int(fromInt(most)));
    const temperature = Math.fround(random() < 0.3 ? 250 + int(150) : 293.15);
    spills.push({ tick: 1 + int(300), x, y, temperature, contents: [...contents] });
  }
  return { name: `puddles ${seed}`, powered: true, ticks: 1000, entities: world.save(), spills };
}

/** Worlds whose reactions would do something to the room are left out: the sandbox only reports those. */
function quiet({ entities, powered, ticks, spills = [] }: Scenario): boolean {
  const world = new World(FLOOR, seeded(1));
  for (const saved of entities) world.restore(saved); // all in one tick, the way the recorder spawned them
  world.setPowered(powered);
  for (let tick = 1; tick <= ticks; tick++) {
    for (const spill of spills) if (spill.tick === tick) pourOut(world, spill);
    world.tick();
  }
  return world.events.length === 0;
}

if (process.argv[2]) {
  const scenarios = [medicineLine()];
  for (let seed = 1; scenarios.length < 121; seed++) {
    const scenario = randomScenario(seed);
    if (quiet(scenario)) scenarios.push(scenario);
  }
  for (let seed = 1; scenarios.length < 201; seed++) {
    const scenario = puddleScenario(seed);
    if (quiet(scenario)) scenarios.push(scenario);
  }
  writeFileSync(process.argv[2], JSON.stringify(scenarios));
  console.log(`${scenarios.length} scenarios, ${scenarios.reduce((n, s) => n + s.entities.length, 0)} pieces`);
}
