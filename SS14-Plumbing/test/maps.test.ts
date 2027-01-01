import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fromInt } from "../src/engine/fixed.ts";
import { Site, type StationMap, type TileKind } from "../src/engine/site.ts";
import { solutionOf } from "../src/engine/solution.ts";
import { DECONSTRUCT, Game, recipeOf } from "../src/ui/game.ts";
import { decode, encode } from "../src/ui/share.ts";

/** A room of 3 by 3 with walls all around, a table in the middle and a chair south of it */
const ROOM: StationMap = {
  id: "room", name: "Room", w: 5, h: 5, lab: [2, 2],
  kinds: Array.from({ length: 25 }, (_, i): TileKind => (i % 5 % 4 && Math.floor(i / 5) % 4 ? "floor" : "wall")),
  skins: Array.from({ length: 25 }, () => 0),
  props: [{ art: 0, x: 2.5, y: 2.5, depth: 0, solid: true }, { art: 0, x: 2.5, y: 3.5, depth: 0, solid: false }],
};
const inRoom = (): Game => {
  const game = new Game();
  game.load([], new Site(ROOM));
  return game;
};
const names = (game: Game, x: number, y: number) => game.world.at(x, y).map((e) => e.proto);

test("machines need a free tile, and taking the furniture away makes one", () => {
  const game = inRoom();
  game.choose(recipeOf("PlumbingRpldTank")!);
  game.build(0, 0, 0, null);
  game.build(2, 0, 0, null);
  assert.deepEqual([names(game, 0, 0), names(game, 2, 0)], [[], []]);
  game.build(0, -1, 0, null);
  assert.deepEqual(names(game, 0, -1), ["PlumbingTank"]);

  game.choose(DECONSTRUCT);
  game.build(0, 0, 0, null);
  game.choose(recipeOf("PlumbingRpldTank")!);
  game.build(0, 0, 0, null);
  assert.deepEqual(names(game, 0, 0), ["PlumbingTank"]);
  game.undo();
  game.undo();
  assert.ok(game.world.site!.isOccupied(0, 0));
  game.redo();
  assert.ok(!game.world.site!.isOccupied(0, 0));
});

test("ducts go under tables and walls, but not outside the map", () => {
  const game = inRoom();
  for (const x of [-3, -2, 0]) game.build(x, 0, 0, null);
  assert.deepEqual([-3, -2, 0].map((x) => names(game, x, 0).length), [0, 1, 1]);
});

test("a spill stays inside the walls", () => {
  const { world } = inRoom();
  const water = solutionOf(2000, false);
  water.add("Water", fromInt(2000));
  world.puddles.spill(0, 0, water);
  world.run(30);
  assert.equal(world.puddles.list.length, 9);
  assert.ok(world.puddles.list.every((p) => Math.abs(p.x) <= 1 && Math.abs(p.y) <= 1));
});

test("a link carries the map and what was taken out of it, and links without a map still work", async () => {
  const game = inRoom();
  game.choose(DECONSTRUCT);
  game.build(0, 0, 0, null);
  assert.deepEqual(await decode(await encode(game.save())), { pieces: [], map: "room", cleared: [0] });
  const pieces = [{ p: "PlumbingTank", x: 0, y: 0, r: 0 }];
  assert.deepEqual(await decode(await encode({ pieces })), { pieces });
  game.restart();
  assert.deepEqual([...game.world.site!.cleared], [0]);
});

const FOLDER = new URL("../src/maps/", import.meta.url);
const read = (file: string) => JSON.parse(readFileSync(new URL(file, FOLDER), "utf8"));

test("every station in the list has its files, and they fit together", () => {
  const files = readdirSync(FOLDER);
  for (const { id, w, h } of read("index.json")) {
    const map = read(`${id}.json`);
    assert.ok(files.includes(`${id}.webp`) && files.includes(`${id}-preview.webp`), id);
    assert.deepEqual([map.w, map.h, map.kinds.length, map.skins.length], [w, h, w * h, w * h], id);
    const arts = [...map.skins, ...map.props.map((p: number[]) => p[0])];
    assert.ok(Math.max(...arts) < map.places.length, id);
    const [x, y] = map.lab;
    assert.notEqual(map.names[map.kinds.charCodeAt(y * w + x) - 97], "space", id);
  }
});
