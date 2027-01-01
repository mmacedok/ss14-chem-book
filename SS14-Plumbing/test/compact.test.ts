/** The smallest builds have every machine that was asked for, each on a tile of its own. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { compact, tidiest, type Shape } from "../gen/compact.ts";

const KINDS = ["Synthesizer", "Input", "Reactor", "InlineFilter", "SmartDispenser"];
const known = JSON.parse(readFileSync(new URL("../gen/shapes.json", import.meta.url), "utf8")) as Record<string, [string, number, number, number][]>;

test("every known shape has its machines, one piece to a tile", () => {
  for (const [key, pieces] of Object.entries(known)) {
    assert.deepEqual(KINDS.map((kind) => pieces.filter(([p]) => p === `Plumbing${kind}`).length), [...key.split("-").map(Number), 1], key);
    assert.equal(new Set(pieces.map(([, x, y]) => `${x},${y}`)).size, pieces.length, key);
  }
});

test("bicaridine fits in two rows of three", () => {
  const shape: Shape = [3, 0, 1, false];
  const pieces = compact(shape);
  assert.ok(Math.max(...pieces.map((p) => p.x)) <= 2 && Math.max(...pieces.map((p) => p.y)) <= 1);
});

test("synthesizers stay side by side, on as few rows as fit", () => {
  const pieces = tidiest([8, 4, 10, true], 7, 5)!;
  const synths = pieces.filter(({ p }) => p === "PlumbingSynthesizer");
  assert.equal(synths.filter(({ x, y }) => !synths.some((other) => other.x === x + 1 && other.y === y)).length, 2);
});
