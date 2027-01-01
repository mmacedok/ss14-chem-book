/** The machines that the RPLD doesn't make, and mixing by hand. The real game was never recorded with these: the numbers come from its code and data. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { dispense, feed, insert, masterMove, pack, reclaim, startGrinding, startMixing } from "../src/engine/bench.ts";
import { entities, grindables, machines, recipes, vesselKinds } from "../src/engine/data.ts";
import type { Entity } from "../src/engine/entity.ts";
import { fromInt } from "../src/engine/fixed.ts";
import { Placer } from "../src/engine/placer.ts";
import { addReagent } from "../src/engine/reactions.ts";
import { Rpld } from "../src/engine/rpld.ts";
import { summarize } from "../src/engine/summary.ts";
import { Vessel } from "../src/engine/vessels.ts";
import { World } from "../src/engine/world.ts";
import { CONTAINERS, DECONSTRUCT, FLOOR, Game } from "../src/ui/game.ts";
import { bodyOf, layersOf } from "../src/ui/looks.ts";
import sheets from "../src/data/sheets.json" with { type: "json" };

const vessel = (id: string, contents: Record<string, number> = {}): Vessel => {
  const made = new Vessel(vesselKinds.get(id)!);
  for (const [what, n] of Object.entries(contents)) made.solution.add(what, fromInt(n));
  return made;
};
const has = (solution: { contents: { id: string; amount: number }[] }, expected: Record<string, number>) =>
  assert.deepEqual(Object.fromEntries(solution.contents.map((q) => [q.id, q.amount / 100])), expected);
function stand(id: string, turns = 0): { world: World; it: Entity } {
  const world = new World(FLOOR);
  const it = world.spawn(id, 0, 0, turns);
  world.graph.update();
  return { world, it };
}
const beakerOf = (it: Entity) => it.beaker!.vessel!.solution;

test("the RPLD holds only what it makes in the game", () => {
  assert.equal(recipes.length, 19);
  for (const { id } of machines) assert.ok(!recipes.some((r) => r.prototype === id), id);
});

test("every machine can be placed, drawn, saved, loaded and taken away", () => {
  const sprites = sheets.sprites.sprites as Record<string, unknown>;
  for (const machine of machines) {
    const world = new World(FLOOR);
    const placer = new Placer();
    placer.machine = machine;
    const placed = placer.use(world, 2, 3, null);
    assert.ok(placed.ok);
    const it = placed.run()!;
    world.run(1);
    for (const powered of [true, false]) for (const { sprite } of layersOf(it, powered)) assert.ok(sprites[sprite], sprite);
    for (const running of [true, false]) assert.ok(sprites[bodyOf(machine.id, 1, running).sprite]);
    assert.ok(!placer.use(world, 2, 3, null).ok, "two machines on a tile");
    const copy = new World(FLOOR);
    copy.load(JSON.parse(JSON.stringify(world.save())));
    assert.deepEqual(copy.save(), world.save());
    const gun = new Rpld();
    gun.recipe = DECONSTRUCT;
    assert.ok(!gun.use(world, 2, 3, 0, it).ok, `the RPLD deconstructs the ${machine.id}`);
    placer.removing = true;
    const gone = placer.use(world, 2, 3, it);
    assert.ok(gone.ok);
    gone.run();
    assert.equal(world.entities.size, 0);
  }
});

test("only what the RPLD made is left alone by the machine menu", () => {
  const { world, it } = stand("PlumbingTank");
  const placer = new Placer();
  placer.removing = true;
  assert.ok(!placer.use(world, 0, 0, it).ok);
});

test("dispensers fill the beaker inside from their bottles and refuse what doesn't fit", () => {
  const { world, it } = stand("ChemDispenser");
  assert.equal(dispense(it, "Sulfur", world).refusal, "reagent-dispenser-window-no-container-loaded-text");
  assert.equal(insert(it, "beakerSlot", vessel("Jug")), undefined); // a jug doesn't fit in the slot
  assert.equal(insert(it, "beakerSlot", vessel("Beaker")), null);
  it.dispenser!.amount = 40;
  assert.equal(dispense(it, "Sulfur", world).amount, 4000);
  assert.equal(dispense(it, "Sulfur", world).refusal, "reagent-dispenser-component-cannot-fit-message");
  has(beakerOf(it), { Sulfur: 40 });
  assert.equal(it.dispenser!.jugs.find((j) => j.id === "Sulfur")!.left, 20000);
});

test("the chemical dispenser makes eight chemicals from its power cell", () => {
  const { world, it } = stand("ChemDispenser");
  insert(it, "beakerSlot", vessel("BluespaceBeaker"));
  world.setPowered(false);
  it.dispenser!.amount = 120;
  assert.equal(dispense(it, "Silicon", world).amount, 12000); // 600 of its 720
  assert.equal(dispense(it, "Silicon", world).refusal, "reagent-dispenser-popup-no-energy");
  assert.equal(dispense(it, "Oxygen", world).amount, 12000); // free
  world.setPowered(true);
  world.run(97); // 5 a second
  assert.equal(dispense(it, "Silicon", world).amount, 12000);
});

test("drink dispensers hold what the game stocks them with", () => {
  for (const [id, count, first] of [["BoozeDispenser", 12, "Ale"], ["SodaDispenser", 19, "CoconutWater"], ["CoffeeDispenser", 7, "Coffee"]] as const) {
    const { world, it } = stand(id);
    assert.equal(it.dispenser!.jugs.length, count);
    insert(it, "beakerSlot", vessel("LargeBeaker"));
    assert.equal(dispense(it, first, world).amount, 1000);
    has(beakerOf(it), { [first]: 10 });
  }
});

test("pipes draw from the beaker in a dispenser only while its valve is open, and never from a vial", () => {
  const { world, it } = stand("ChemDispenser");
  const tank = world.spawn("PlumbingTank", 1, 0); // its inlet faces west
  const inlet = tank.nodes.find((n) => n.name === tank.inlet!.names[0])!;
  while (inlet.dir !== 4) world.rotate(tank, 1);
  insert(it, "beakerSlot", vessel("Beaker", { Water: 30 }));
  world.run(5);
  assert.equal(tank.solution("tank").volume, 0);
  it.outlet!.enabled = true;
  world.run(5);
  has(tank.solution("tank"), { Water: 30 });
  insert(it, "beakerSlot", vessel("ChemistryEmptyVial", { Water: 30 }));
  world.run(5);
  has(tank.solution("tank"), { Water: 30 });
});

test("a ChemMaster pulls 40u at a time into a buffer where nothing reacts", () => {
  const { world, it } = stand("ChemMaster");
  const tank = world.spawn("PlumbingTank", 1, 0);
  const outlet = tank.nodes.find((n) => tank.outlet!.names.includes(n.name))!;
  while (outlet.dir !== 4) world.rotate(tank, 1);
  tank.solution("tank").add("Water", fromInt(100));
  it.solution("buffer").add("Potassium", fromInt(10)); // it would blow up anywhere else
  world.run(0.1);
  has(it.solution("buffer"), { Potassium: 10, Water: 40 });
  world.run(5);
  has(it.solution("buffer"), { Potassium: 10, Water: 100 });
});

test("a ChemMaster moves, throws away and packs", () => {
  const { world, it } = stand("ChemMaster");
  const pieces = (n: number, dose: number) => pack(it, dose, n, world);
  assert.equal(pieces(1, 10), "chem-master-window-no-output-container-loaded-text");
  insert(it, "beakerSlot", vessel("LargeBeaker", { Bicaridine: 100, Water: 20 }));
  masterMove(it, "Bicaridine", fromInt(60), false, world);
  has(it.solution("buffer"), { Bicaridine: 60 });
  it.master!.discard = true;
  masterMove(it, "Water", fromInt(20), false, world);
  has(beakerOf(it), { Bicaridine: 40 });
  it.master!.discard = false;
  insert(it, "outputSlot", vessel("PillCanister"));
  assert.equal(pieces(5, 10), "chem-master-window-beaker-low-text");
  assert.equal(pieces(2, 15), null);
  has(beakerOf(it), { Bicaridine: 10 });
  const pills = it.slots.get("outputSlot")!.vessel!.pills;
  assert.equal(pills.length, 2);
  has(pills[0].contents, { Bicaridine: 15 });
  it.master!.internal = true;
  assert.equal(pieces(50, 5), null); // ten fit in a canister
  assert.equal(pills.length, 10);
  has(it.solution("buffer"), { Bicaridine: 20 });
  assert.equal(pieces(1, 5), "chem-master-window-create-pill-full-tooltip");
  it.slots.get("outputSlot")!.vessel = vessel("ChemistryEmptyBottle01");
  assert.equal(pieces(1, 20), null);
  has(it.slots.get("outputSlot")!.vessel!.solution, { Bicaridine: 20 });
});

test("the ChemMaster 1000 holds less and makes smaller pills", () => {
  const { world, it } = stand("ChemMaster1k");
  assert.equal(it.solution("buffer").maxVolume, 50000);
  insert(it, "beakerSlot", vessel("Beaker", { Bicaridine: 60 }));
  insert(it, "outputSlot", vessel("PatchPack"));
  pack(it, 6, 1, world);
  assert.equal(it.slots.get("outputSlot")!.vessel!.pills.length, 0);
  pack(it, 5, 1, world);
  assert.equal(it.slots.get("outputSlot")!.vessel!.pills[0].patch, true);
});

test("the centrifuge takes vials and separates after ten seconds", () => {
  const { world, it } = stand("MachineCentrifuge");
  assert.equal(startMixing(it, world), "solution-container-mixer-popup-nothing-to-mix");
  assert.equal(insert(it, "mixer", vessel("Beaker")), undefined);
  insert(it, "mixer", vessel("ChemistryEmptyVial", { Blood: 20 }));
  assert.equal(startMixing(it, world), null);
  assert.equal(insert(it, "mixer", vessel("ChemistryEmptyVial")), undefined); // nothing goes in or out while it spins
  world.run(9.9);
  has(beakerOf(it), { Blood: 20 });
  assert.ok(it.running);
  world.run(0.2);
  has(beakerOf(it), { Water: 11, Iron: 0.5, Sugar: 2, CarbonDioxide: 3, Protein: 4 });
  assert.ok(!it.running);
});

test("without power the centrifuge stops and nothing separates", () => {
  const { world, it } = stand("MachineCentrifuge");
  insert(it, "mixer", vessel("ChemistryEmptyVial", { Blood: 20 }));
  startMixing(it, world);
  world.run(5);
  world.setPowered(false);
  world.run(10);
  has(beakerOf(it), { Blood: 20 });
  assert.equal(startMixing(it, world), "solution-container-mixer-no-power");
});

test("the electrolysis unit splits water in five seconds", () => {
  const { world, it } = stand("MachineElectrolysisUnit");
  insert(it, "mixer", vessel("Beaker", { Water: 30 }));
  startMixing(it, world);
  world.run(4.9);
  has(beakerOf(it), { Water: 30 });
  world.run(0.2);
  assert.ok(beakerOf(it).amountOf("Hydrogen") > 0 && beakerOf(it).amountOf("Oxygen") > 0);
  assert.equal(beakerOf(it).amountOf("Water"), 0);
});

test("a hotplate heats with 160 W and sets off what needs heat", () => {
  const { world, it } = stand("ChemistryHotplate");
  insert(it, "placed", vessel("Beaker", { Water: 40 }));
  const before = beakerOf(it).temperature;
  const capacity = beakerOf(it).getHeatCapacity();
  world.run(10);
  assert.ok(Math.abs(beakerOf(it).temperature - before - 1600 / capacity) < 0.01);
  world.setPowered(false);
  const hot = beakerOf(it).temperature;
  world.run(5);
  assert.equal(beakerOf(it).temperature, hot);
});

test("a reagent grinder grinds stacks as far as they fit, and nothing it can't grind", () => {
  const { world, it } = stand("KitchenReagentGrinder");
  const steel = [...grindables.values()].find((g) => g.id === "SheetSteel")!;
  const each = steel.grind.reduce((sum, [, n]) => sum + n, 0);
  insert(it, "beakerSlot", vessel("Beaker"));
  assert.equal(startGrinding(it, "grind", world), "solution-container-mixer-popup-nothing-to-mix");
  feed(it, "SheetSteel", 30);
  assert.equal(startGrinding(it, "juice", world), "not-all-juice");
  assert.equal(startGrinding(it, "grind", world), null);
  world.run(3.4);
  assert.equal(beakerOf(it).volume, 0);
  world.run(0.2);
  const fits = Math.floor(60 / each);
  assert.equal(beakerOf(it).volume, fromInt(fits * each));
  assert.deepEqual(it.grinder!.items, [{ id: "SheetSteel", count: 30 - fits }]);
  for (let i = 0; i < 9; i++) feed(it, "FoodBanana");
  assert.equal(it.grinder!.items.length, 6);
});

test("the industrial grinder keeps what it grinds for the pipes", () => {
  const { world, it } = stand("ReagentGrinderIndustrial");
  assert.equal(reclaim(it, "SheetSteel", world), "reclaimer-off");
  it.reclaimer!.enabled = true;
  reclaim(it, "SheetSteel", world);
  const one = it.solution("solution").volume;
  assert.equal(one, fromInt(grindables.get("SheetSteel")!.grind.reduce((sum, [, n]) => sum + n, 0)));
  const tank = world.spawn("PlumbingTank", 1, 0);
  while (tank.nodes.find((n) => n.name === tank.inlet!.names[0])!.dir !== 4) world.rotate(tank, 1);
  world.run(5);
  assert.equal(tank.solution("tank").volume, one);
  addReagent(it.solution("solution"), "Water", fromInt(480));
  reclaim(it, "SheetSteel", world);
  assert.equal(world.puddles.list.length > 0, true); // full: on the floor
});

test("jug to jug by hand: put down, pour, heat and stir", () => {
  const game = new Game();
  game.load([]);
  game.hold(CONTAINERS.find((c) => c.id === "Jug")!);
  game.fillHeld("Water", 60);
  game.putDown(3, 3);
  const jug = game.world.allAt(3, 3)[0];
  has(jug.solution("drink"), { Water: 60 });
  assert.equal(game.held.solution.volume, 0);
  game.fillHeld("Oxygen", 60);
  game.held.transfer = fromInt(30);
  game.useContainer(jug);
  has(jug.solution("drink"), { Water: 60, Oxygen: 30 });
  has(game.held.solution, { Oxygen: 30 });
  game.pickUp(jug); // the one in hand still has something, so they change places
  has(game.held.solution, { Water: 60, Oxygen: 30 });
  has(game.world.allAt(3, 3)[0].solution("drink"), { Oxygen: 30 });
});

test("some drinks need a spoon and others a shaker", () => {
  const game = new Game();
  game.load([]);
  game.hold(CONTAINERS.find((c) => c.id === "DrinkShaker")!);
  game.fillHeld("Gin", 20);
  game.fillHeld("Vermouth", 10);
  const before = JSON.stringify(game.held.solution.contents);
  game.mix("Shake");
  game.mix("Stir");
  assert.notEqual(JSON.stringify(game.held.solution.contents), before);
});

test("what was put in by hand comes back when a build runs again", () => {
  const game = new Game();
  game.load([{ p: "ChemDispenser", x: 0, y: 0, r: 0 }, { p: "PlumbingTank", x: 1, y: 0, r: 0 }]);
  const it = () => game.world.at(0, 0)[0];
  const tank = game.world.at(1, 0)[0];
  while (tank.nodes.find((n) => n.name === tank.inlet!.names[0])!.dir !== 4) game.world.rotate(tank, 1);
  game.hold(CONTAINERS.find((c) => c.id === "Beaker")!);
  game.fillHeld("Water", 20);
  game.insertHeld(it(), "beakerSlot");
  it().outlet!.enabled = true;
  game.world.run(5);
  assert.equal(beakerOf(it()).volume, 0);
  game.restart();
  has(beakerOf(it()), { Water: 20 });
  assert.ok(it().outlet!.enabled);
  game.world.run(5);
  has(game.world.at(1, 0)[0].solution("tank"), { Water: 20 });
});

test("taking a machine away can be undone, with the beaker in it", () => {
  const game = new Game();
  game.load([{ p: "ChemMaster", x: 0, y: 0, r: 1, v: { beakerSlot: { k: "Beaker", s: { contents: [["Water", 3000]], temperature: 293.15 } } } }]);
  game.chooseMachine(null);
  game.place(0, 0, game.world.at(0, 0)[0]);
  assert.equal(game.world.entities.size, 0);
  game.undo();
  has(beakerOf(game.world.at(0, 0)[0]), { Water: 30 });
});

test("a link with nonsense in it loads without trouble", () => {
  const world = new World(FLOOR);
  world.load([
    { p: "ChemMaster", x: 0, y: 0, r: 0, v: { beakerSlot: { k: "Jug" }, outputSlot: { k: "nope" }, other: 1 }, cm: { label: 5, pillType: 99, dosage: -3 } },
    { p: "ChemDispenser", x: 2, y: 0, r: 0, di: { a: "x", j: [-5, 1e9] } },
    { p: "KitchenReagentGrinder", x: 4, y: 0, r: 0, gr: [{ id: "nope" }, { id: "SheetSteel", count: 1e9 }, null] },
  ]);
  world.run(1);
  assert.equal(world.at(0, 0)[0].beaker!.vessel, null);
  assert.equal(world.at(0, 0)[0].master!.pillType, 19);
  assert.equal(world.at(2, 0)[0].dispenser!.jugs[1].left, 24000);
  assert.deepEqual(world.at(4, 0)[0].grinder!.items, [{ id: "SheetSteel", count: 30 }]);
});

test("machines from the other menu cost no charges", () => {
  const sum = summarize([{ p: "ChemMaster", x: 0, y: 0, r: 0 }, { p: "PlumbingTank", x: 1, y: 0, r: 0 }, { p: "Beaker", x: 3, y: 0, r: 0 }], 2);
  assert.equal(sum.charges, recipes.find((r) => r.prototype === "PlumbingTank")!.cost ?? 1);
  assert.equal(sum.machines, 2);
});

test("every container is known by its name and size in the game", () => {
  assert.deepEqual(CONTAINERS.map((c) => [c.name, c.units]), [["mini vial", 15], ["vial", 30], ["beaker", 60], ["large beaker", 120], ["jug", 240], ["bluespace beaker", 1200], ["shaker", 90]]);
  for (const c of CONTAINERS) assert.ok(entities[c.id]);
});
