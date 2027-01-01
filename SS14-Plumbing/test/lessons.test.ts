/** Every lesson can be done with the pieces it offers, isn't done from the start, and its hints lead to the end. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { recipes } from "../src/engine/data.ts";
import { TICKS_PER_SECOND, World } from "../src/engine/world.ts";
import { FLOOR, Game } from "../src/ui/game.ts";
import { isDone, LESSONS, nextHint, pieceIds, type Lesson, type Piece } from "../src/ui/lessons.ts";

const PATIENCE = 180;

/** Runs a build until the lesson is done. Returns the seconds it took. */
function secondsToFinish(lesson: Lesson, build: Piece[]): number | null {
  const world = new World(FLOOR);
  world.load(build);
  for (let tick = 0; tick < PATIENCE * TICKS_PER_SECOND; tick++) {
    world.tick();
    if (isDone(lesson, world)) return tick / TICKS_PER_SECOND;
  }
  return null;
}

for (const lesson of LESSONS) {
  test(`lesson ${lesson.id}: the finished build works, the first one doesn't`, () => {
    const seconds = secondsToFinish(lesson, lesson.finished);
    assert.notEqual(seconds, null, "the finished build never gets there");
    assert.equal(secondsToFinish(lesson, lesson.start), null);
  });

  test(`lesson ${lesson.id}: its pieces are enough`, () => {
    const offered = pieceIds(lesson).map((id) => {
      const recipe = recipes.find((r) => r.id === id);
      assert.ok(recipe, id);
      return recipe.prototype;
    });
    const given = lesson.start.map((p) => JSON.stringify(p));
    for (const piece of lesson.finished) {
      if (!given.includes(JSON.stringify(piece)) && !lesson.start.some((p) => p.p === piece.p && p.x === piece.x && p.y === piece.y)) {
        assert.ok(offered.includes(piece.p.replace(/Alt\d$/, "")), `${piece.p} isn't offered`);
      }
    }
  });

  test(`lesson ${lesson.id}: doing what the hints say finishes it`, () => {
    const world = new World(FLOOR);
    world.load(lesson.start);
    for (let i = 0; i < 100; i++) {
      world.run(3); // machines go on working while somebody reads
      const hint = nextHint(lesson, world);
      if (!hint) break;
      const piece = lesson.finished.find((p) => p.x === hint.x && p.y === hint.y && (hint.proto ? p.p === hint.proto : hint.tool !== "hand" || !p.p.includes("Duct")))!;
      if (hint.proto) {
        const { p, x, y, r } = piece;
        world.spawn(p, x, y, r);
      } else if (hint.tool === "plunger") {
        world.plunge(world.at(hint.x, hint.y).find((e) => !e.isDuct)!);
      } else if (hint.tool === "screwdriver") {
        const duct = world.allAt(hint.x, hint.y).find((e) => e.proto !== piece.p)!;
        world.setLayer(duct, (duct.nodes[0].layer + 1) % 3);
      } else if (hint.tool === "deconstruct") {
        world.remove(world.allAt(hint.x, hint.y).find((e) => e.proto !== piece.p || e.turns !== piece.r)!);
      } else world.allAt(hint.x, hint.y).find((e) => e.proto === piece.p)!.restore(piece);
    }
    assert.equal(nextHint(lesson, world), null);
    world.run(PATIENCE);
    assert.ok(isDone(lesson, world));
  });
}

const layers = LESSONS.find((l) => l.id === "layers")!;
const verticals = [1, -1].map((y) => ({ p: "PlumbingDuctStraight", x: 0, y, r: 0 }));

test("the lesson about layers can't be done on one layer", () => {
  assert.equal(secondsToFinish(layers, [...layers.start, ...verticals]), null);
});

test("ducts built on the wrong layer are fixed with the screwdriver", () => {
  const game = new Game();
  game.load([...layers.start, ...verticals]);
  const hint = nextHint(layers, game.world)!;
  assert.equal(hint.tool, "screwdriver");
  for (const { x, y } of verticals) game.changeLayer(game.world.at(x, y)[0]);
  game.world.spawn("PlumbingDuctStraightAlt1", 0, 0);
  assert.equal(nextHint(layers, game.world), null);
  game.restart();
  game.world.run(PATIENCE);
  assert.ok(isDone(layers, game.world));
});

test("a manifold is right on any layer and either way up", () => {
  const under = LESSONS.find((l) => l.id === "under")!;
  for (const layer of ["", "Alt1", "Alt2"]) for (const r of [0, 2]) {
    const build = under.finished.map((piece) => piece.p === "PlumbingDuctManifold" ? { ...piece, p: piece.p + layer, r } : piece);
    const world = new World(FLOOR);
    world.load(build);
    assert.equal(nextHint(under, world), null);
    assert.notEqual(secondsToFinish(under, build), null);
  }
});
