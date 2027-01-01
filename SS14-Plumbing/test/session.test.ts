import assert from "node:assert/strict";
import { test } from "node:test";
import { World } from "../src/engine/world.ts";
import { TEN } from "../src/ui/community.ts";
import { Flow } from "../src/ui/flow.ts";
import { DECONSTRUCT, FLOOR, Game } from "../src/ui/game.ts";
import { LESSONS, type Piece } from "../src/ui/lessons.ts";
import { findProblems } from "../src/ui/problems.ts";

function run(build: Piece[], seconds: number) {
  const world = new World(FLOOR);
  const flow = new Flow(world);
  world.load(build);
  world.run(seconds);
  return { world, flow, problems: findProblems(world, flow) };
}
const lesson = (id: string) => LESSONS.find((l) => l.id === id)!;

test("the broken build gets each of its mistakes pointed out", () => {
  const { problems } = run(lesson("wrong").start, 15);
  const all = problems.map((p) => `${p.x},${p.y} ${p.title}: ${p.text}`).join("\n");
  assert.match(all, /1,1 Ducts that don't join: .*Primary.*Secondary/);
  assert.match(all, /iron synthesizer: Nothing on its line asks for iron/);
  assert.match(all, /reactor: Waiting for .*carbon.*/);
  assert.match(all, /output: The inlet \(red\) has a duct next to it that doesn't point at it/);
});

for (const { id, finished } of LESSONS) {
  test(`nothing is reported as broken in the finished build of ${id}`, () => {
    const bad = run(finished, 12).problems.filter((p) => p.kind === "bad");
    assert.deepEqual(bad, []);
  });
}

test("a synthesizer that is switched while full says what blocks it", () => {
  const { world, flow } = run(lesson("wrong").start, 5);
  const synth = world.at(0, 2)[0];
  synth.synth!.selected = "Carbon";
  world.run(5);
  assert.match(findProblems(world, flow).map((p) => p.text).join(), /Blocked: it still holds iron/);
  world.plunge(synth);
  world.run(5);
  assert.doesNotMatch(findProblems(world, flow).map((p) => p.text).join(), /Blocked/);
});

test("a chemical's story adds up", () => {
  const { flow, world } = run(lesson("mix").finished, 20);
  const legs = [...flow.legs.get("Carbon")!.values()];
  const sum = (words: RegExp) => legs.filter((l) => words.test(l.text)).reduce((n, l) => n + l.amount, 0);
  const held = [...world.entities.values()].flatMap((e) => [...e.solutions.values()]).reduce((n, s) => n + s.amountOf("Carbon"), 0);
  assert.ok(sum(/^made by/) > 0);
  assert.equal(sum(/^made by/), sum(/^turned into/) + held);
  assert.ok([...flow.stretches.values()].some((s) => s.ids.has("Inaprovaline")));
});

test("running again from the start gives back what was poured in", () => {
  const game = new Game();
  game.load([{ p: "PlumbingInput", x: 0, y: 0, r: 0 }, { p: "PlumbingOutput", x: 1, y: 0, r: 0 }]);
  game.fillHeld("Water", 50);
  game.useContainer(game.world.at(0, 0)[0]);
  game.world.run(10);
  assert.equal(game.world.at(1, 0)[0].solution("output").volume, 5000);
  game.restart();
  assert.equal(game.world.at(0, 0)[0].solution("input").volume, 5000);
  assert.equal(game.world.at(1, 0)[0].solution("output").volume, 0);
});

test("deconstructing is instant and can be undone", () => {
  const game = new Game();
  game.load([{ p: "PlumbingTank", x: 0, y: 0, r: 0 }]);
  game.choose(DECONSTRUCT);
  game.build(0, 0, 0, game.world.at(0, 0)[0]);
  assert.equal(game.world.at(0, 0).length, 0);
  game.undo();
  assert.equal(game.world.at(0, 0)[0].proto, "PlumbingTank");
});

test("a set that works has no problems to show, however many reactors share a line", () => {
  const game = new Game();
  game.load(TEN);
  game.world.run(300);
  assert.deepEqual(findProblems(game.world, game.flow).filter((p) => p.kind === "bad"), []);
  assert.deepEqual(findProblems(game.world, game.flow).filter((p) => p.text.includes("shared")), []);
});

test("the screwdriver moves a duct through the layers, loosens it when it doesn't fit, and can be undone", () => {
  const game = new Game();
  game.load([{ p: "PlumbingDuctStraight", x: 0, y: 0, r: 0 }, { p: "PlumbingDuctFourwayAlt2", x: 0, y: 0, r: 0 }]);
  const [duct] = game.world.at(0, 0);
  game.changeLayer(duct);
  assert.equal(duct.proto, "PlumbingDuctStraightAlt1");
  assert.ok(duct.anchored);
  game.changeLayer(duct);
  assert.equal(duct.proto, "PlumbingDuctStraightAlt2");
  assert.ok(!duct.anchored);
  game.undo();
  game.undo();
  assert.deepEqual(game.world.at(0, 0).map((e) => e.proto).sort(), ["PlumbingDuctFourwayAlt2", "PlumbingDuctStraight"]);
});
