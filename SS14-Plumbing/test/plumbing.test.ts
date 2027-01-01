import assert from "node:assert/strict";
import { test } from "node:test";
import { recipes } from "../src/engine/data.ts";
import type { Entity } from "../src/engine/entity.ts";
import { fromDouble } from "../src/engine/fixed.ts";
import { Rpld, type Mode } from "../src/engine/rpld.ts";
import { World } from "../src/engine/world.ts";

/** Update every machine once: they all run 61 game ticks apart. */
const CYCLE = 61;
const FLOOR = { left: -20, right: 20, bottom: -20, top: 20 };
const seeded = (seed = 1) => () => (seed = (seed * 48271) % 2147483647) / 2147483647;

class Bench {
  world = new World(FLOOR, seeded());
  gun = new Rpld();

  build(id: string, x: number, y: number, turns = 0, mode: Mode = "primary"): Entity {
    this.gun.recipe = recipes.find((r) => r.id === `PlumbingRpld${id}`)!;
    this.gun.turns = turns;
    this.gun.mode = mode;
    const outcome = this.gun.use(this.world, x, y, this.gun.layerFor(0, 0), null);
    if (!outcome.ok) throw new Error(outcome.message);
    return outcome.run()!;
  }

  cycles(n: number): void {
    for (let i = 0; i < n * CYCLE; i++) this.world.tick();
  }
}

const fill = (e: Entity, solution: string, contents: Record<string, number>) => {
  for (const [id, units] of Object.entries(contents)) e.solution(solution).add(id, fromDouble(units));
};
const has = (e: Entity, solution: string) =>
  Object.fromEntries(e.solution(solution).contents.map((q) => [q.id, q.amount / 100]));

test("an output pulls 20u through a duct every update", () => {
  const b = new Bench();
  const input = b.build("Input", 0, 2);
  b.build("DuctStraight", 0, 1);
  const output = b.build("Output", 0, 0);
  fill(input, "input", { Water: 50 });
  b.world.tick();
  assert.deepEqual(has(output, "output"), { Water: 20 });
  b.cycles(1);
  assert.deepEqual(has(output, "output"), { Water: 40 });
  b.cycles(1);
  assert.deepEqual(has(output, "output"), { Water: 50 });
  assert.deepEqual(has(input, "input"), {});
});

test("ducts only meet on their own layer, and a manifold joins all three", () => {
  const b = new Bench();
  const input = b.build("Input", 0, 4);
  b.build("DuctStraight", 0, 3);
  b.build("DuctStraight", 0, 2, 0, "secondary");
  b.build("DuctStraight", 0, 1, 0, "secondary");
  const output = b.build("Output", 0, 0);
  fill(input, "input", { Water: 50 });
  b.cycles(2);
  assert.deepEqual(has(output, "output"), {});
  b.world.remove(b.world.at(0, 2)[0]);
  b.build("DuctManifold", 0, 2);
  b.cycles(1);
  assert.notDeepEqual(has(output, "output"), {});
});

test("placing over the same layer deletes what was there", () => {
  const b = new Bench();
  const old = b.build("DuctStraight", 0, 0);
  const other = b.build("DuctStraight", 0, 0, 0, "tertiary");
  b.build("DuctFourway", 0, 0);
  assert.equal(b.world.entities.has(old.id), false);
  assert.equal(b.world.entities.has(other.id), true);
});

test("a fourway over two bends deletes one and falls loose on the other", () => {
  const b = new Bench();
  b.build("DuctBend", 0, 0);
  b.build("DuctBend", 0, 0, 2);
  const fourway = b.build("DuctFourway", 0, 0);
  assert.equal(b.world.allAt(0, 0).length, 2);
  assert.equal(fourway.anchored, false);
});

test("the gun spends charges, refuses occupied tiles and stops when empty", () => {
  const b = new Bench();
  b.build("Reactor", 0, 0);
  assert.equal(b.gun.charges, 42);
  assert.throws(() => b.build("Tank", 0, 0), /already occupied/);
  assert.throws(() => b.build("Reactor", 0, 0), /already exists/);
  b.gun.charges = 2;
  assert.throws(() => b.build("Reactor", 1, 0), /enough charges/);
  b.gun.charges = 0;
  assert.throws(() => b.build("Input", 1, 0), /run out/);
});

test("deconstructing takes two seconds and the target's cost", () => {
  const b = new Bench();
  const tank = b.build("Tank", 0, 0);
  b.gun.recipe = recipes.find((r) => r.mode === "Deconstruct")!;
  assert.equal(b.gun.use(b.world, 0, 0, 0, null).ok, false);
  const outcome = b.gun.use(b.world, 0, 0, 0, tank);
  assert.ok(outcome.ok);
  assert.equal(outcome.delay, 2);
  outcome.run();
  assert.equal(b.gun.charges, 41);
  assert.equal(b.world.entities.size, 0);
});

test("a reactor reacts one update after its targets are met", () => {
  const b = new Bench();
  const input = b.build("Input", 0, 2);
  const reactor = b.build("Reactor", 0, 1);
  const output = b.build("Output", 0, 0);
  fill(input, "input", { Carbon: 10, Oxygen: 10, Sugar: 10 });
  for (const id of ["Carbon", "Oxygen", "Sugar"]) b.world.setReactorTarget(reactor, id, 1000);
  b.world.tick();
  assert.deepEqual(has(reactor, "buffer"), { Carbon: 10, Oxygen: 10 });
  b.cycles(1);
  assert.deepEqual(has(reactor, "buffer"), { Carbon: 10, Oxygen: 10, Sugar: 10 });
  b.cycles(1);
  assert.deepEqual(has(reactor, "buffer"), {});
  b.cycles(2);
  assert.deepEqual(has(output, "output"), { Inaprovaline: 30 });
});

test("without power a reactor cannot heat but still reacts cold", () => {
  const b = new Bench();
  b.world.setPowered(false);
  const input = b.build("Input", 0, 2);
  const reactor = b.build("Reactor", 0, 1);
  fill(input, "input", { Water: 20 });
  b.world.setReactorTarget(reactor, "Water", 2000);
  b.world.setReactorTemperature(reactor, 400);
  b.cycles(10);
  assert.ok(Math.abs(reactor.solution("buffer").temperature - 293.15) < 0.01);
  b.world.setPowered(true);
  b.cycles(1);
  assert.ok(Math.abs(reactor.solution("buffer").temperature - 343.15) < 0.01, "1000 J into 20u is 50 K");
});

test("reactor targets share 120u", () => {
  const b = new Bench();
  const reactor = b.build("Reactor", 0, 0);
  b.world.setReactorTarget(reactor, "Water", 10000);
  b.world.setReactorTarget(reactor, "Iron", 10000);
  b.world.setReactorTarget(reactor, "Carbon", 100);
  assert.deepEqual([...reactor.reactor!.targets], [["Water", 10000], ["Iron", 2000], ["Carbon", 0]]);
});

test("a filter sends listed reagents to its side", () => {
  const b = new Bench();
  const input = b.build("Input", 0, 2);
  const filter = b.build("Filter", 0, 1);
  const rest = b.build("Output", 0, 0);
  const side = b.build("Output", -1, 1);
  b.world.addFilterReagent(filter, "Iron");
  fill(input, "input", { Iron: 20, Water: 20 });
  b.cycles(6);
  assert.deepEqual(has(rest, "output"), { Water: 20 });
  assert.deepEqual(has(side, "output"), { Iron: 20 });
});

test("a tank joins its outlets, a buffer keeps them apart", () => {
  for (const [machine, nets] of [["Tank", 1], ["Buffer", 3]] as const) {
    const b = new Bench();
    const e = b.build(machine, 0, 0);
    b.world.tick();
    assert.equal(new Set(e.nodes.filter((n) => n.name !== "inlet").map((n) => n.net)).size, nets, machine);
  }
});

test("a synthesizer spends its cell, recharges, and locks in what is no longer selected", () => {
  const b = new Bench();
  const synth = b.build("Synthesizer", 0, 1);
  synth.synth!.selected = "Carbon";
  b.world.tick();
  assert.deepEqual(has(synth, "buffer"), { Carbon: 10 });
  assert.equal(Math.floor(b.world.batteryCharge(synth.synth!)), 700);
  synth.synth!.selected = "Iron";
  const output = b.build("Output", 0, 0);
  b.cycles(2);
  assert.deepEqual(has(output, "output"), {});
  assert.equal(b.world.batteryCharge(synth.synth!), 720);
});

test("the pill press works without power and stops at 30 pills", () => {
  const b = new Bench();
  b.world.setPowered(false);
  const tank = b.build("Tank", 0, 1);
  const press = b.build("PillPress", 0, 0);
  fill(tank, "tank", { Bicaridine: 1000 });
  b.cycles(40);
  assert.equal(press.press!.made.length, 30);
  assert.equal(press.press!.made[0].contents.volume, 1000);
});

test("mixing pulls each side's share", () => {
  const b = new Bench();
  const east = b.build("Input", 1, 0);
  const west = b.build("Input", -1, 0);
  const press = b.build("PillPress", 0, 0);
  fill(east, "input", { Bicaridine: 50 });
  fill(west, "input", { Kelotane: 50 });
  press.press!.mixing = true;
  b.world.setMixRatio(press, "east", 70);
  b.cycles(2);
  const pill = Object.fromEntries(press.press!.made[0].contents.contents.map((q) => [q.id, q.amount / 100]));
  assert.deepEqual(pill, { Bicaridine: 7, Kelotane: 3 });
});

test("a smart dispenser takes 40u per update and 240u of each", () => {
  const b = new Bench();
  const tank = b.build("Tank", 0, 1);
  const dispenser = b.build("SmartDispenser", 0, 0);
  fill(tank, "tank", { Water: 300, Iron: 60 });
  b.world.tick();
  assert.equal(dispenser.solution("fridge").volume, 4000);
  b.cycles(12);
  assert.deepEqual(has(dispenser, "fridge"), { Water: 240, Iron: 60 });
});

test("a drain drinks the plunged puddle back into the pipes", () => {
  const b = new Bench();
  const tank = b.build("Tank", 5, 5);
  fill(tank, "tank", { Iron: 12 });
  assert.equal(b.world.plunge(tank), 1200);
  b.build("Drain", 5, 4);
  const output = b.build("Output", 5, 3);
  b.world.run(8);
  assert.deepEqual(has(output, "output"), { Iron: 12 });
  assert.equal(b.world.puddles.list.length, 0);
});

test("cleaning the spills empties the floor and nothing else", () => {
  const b = new Bench();
  const tank = b.build("Tank", 0, 0);
  const other = b.build("Tank", 5, 0);
  fill(tank, "tank", { Iron: 200 });
  fill(other, "tank", { Water: 50 });
  b.world.plunge(tank);
  b.world.run(5);
  assert.ok(b.world.puddles.list.length > 1);
  b.world.puddles.clear();
  b.world.run(5);
  assert.equal(b.world.puddles.list.length, 0);
  assert.deepEqual(has(other, "tank"), { Water: 50 });
});

test("saving and loading keeps the build", () => {
  const b = new Bench();
  const reactor = b.build("Reactor", 0, 0, 1);
  b.build("DuctBend", 1, 0, 3, "tertiary");
  b.world.setReactorTarget(reactor, "Water", 500);
  fill(reactor, "buffer", { Water: 3 });
  const saved = JSON.parse(JSON.stringify(b.world.save()));
  const copy = new World(FLOOR, seeded());
  copy.load(saved);
  assert.deepEqual(JSON.parse(JSON.stringify(copy.save())), saved);
});

test("a condenser turns the gas in its pipe into about 1u of nitrogen a second, and only that with power", () => {
  const b = new Bench();
  const condenser = b.world.spawn("BaseGasCondenser", 0, 0);
  const output = b.build("Output", 1, 0, 1);
  b.world.setPowered(false);
  condenser.condenser!.gas = "Nitrogen";
  b.cycles(10);
  assert.deepEqual(has(condenser, "tank"), {});
  b.world.setPowered(true);
  b.cycles(10);
  const made = (has(output, "output").Nitrogen ?? 0) + (has(condenser, "tank").Nitrogen ?? 0);
  assert.ok(made >= 19 && made <= 21, `${made}u`);
});

test("a saved condenser keeps its gas", () => {
  const b = new Bench();
  const condenser = b.world.spawn("BaseGasCondenser", 0, 0);
  condenser.condenser!.gas = "Plasma";
  b.world.load(b.world.save());
  assert.equal([...b.world.entities.values()][0].condenser!.gas, "Plasma");
});
