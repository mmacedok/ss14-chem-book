import assert from "node:assert/strict";
import { test } from "node:test";
import { summarize } from "../src/engine/summary.ts";
import { BIC_DERM, COMPACT } from "../src/ui/community.ts";
import { Game } from "../src/ui/game.ts";

test("BIC_DERM computes exact RPLD charges, size, and verified outputs", () => {
  const s = summarize(BIC_DERM);
  assert.equal(s.charges, 21);
  assert.equal(s.rplds, 1);
  assert.equal(s.width, 5);
  assert.equal(s.height, 3);
  assert.equal(s.pieces, 10);
  assert.equal(s.machines, 8);
  assert.equal(s.ducts, 2);
  assert.equal(s.verified, true);
  assert.deepEqual([...s.makes].sort(), ["Bicaridine", "Dermaline"]);
});

test("COMPACT handles layered Alt ducts, Plasma input, and all 8 medicines", () => {
  const s = summarize(COMPACT, 180);
  assert.equal(s.ducts, 12);
  assert.ok(s.charges > s.maxCharges);
  assert.equal(s.rplds, Math.ceil(s.charges / s.maxCharges));
  assert.ok(s.inputs.some(([id, amt]) => id === "Plasma" && amt === 10));
  for (const med of ["Bicaridine", "Dermaline", "Puncturase", "Lacerinol", "Leporazine", "Pyrazine", "Insuzine", "DexalinPlus"]) {
    assert.ok(s.makes.includes(med), `missing ${med} in ${s.makes.join(", ")}`);
  }
  assert.equal(s.verified, true);
});

test("empty build summarizes cleanly", () => {
  const s = summarize([]);
  assert.equal(s.charges, 0);
  assert.equal(s.rplds, 0);
  assert.equal(s.pieces, 0);
  assert.equal(s.verified, false);
  assert.deepEqual(s.makes, []);
  assert.deepEqual(s.parts, []);
});

test("game.snapshot() keeps poured-in inputs and drops mid-run leftovers", () => {
  const game = new Game();
  game.load([{ p: "PlumbingInput", x: 0, y: 0, r: 0 }, { p: "PlumbingOutput", x: 1, y: 0, r: 0 }]);
  game.fillHeld("Water", 50);
  game.useContainer(game.world.at(0, 0)[0]);
  game.world.run(10);
  const snap = game.snapshot() as any[];
  const input = snap.find((p) => p.p === "PlumbingInput");
  const output = snap.find((p) => p.p === "PlumbingOutput");
  assert.deepEqual(input.s.input.contents, [["Water", 5000]]);
  assert.equal(output.s, undefined);
});
