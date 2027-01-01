import assert from "node:assert/strict";
import { test } from "node:test";
import type { Entity } from "../src/engine/entity.ts";
import { World } from "../src/engine/world.ts";
import { EXAMPLES } from "../src/ui/examples.ts";
import { FLOOR } from "../src/ui/game.ts";

function run(name: string, seconds: number): Entity[] {
  const world = new World(FLOOR);
  world.load(EXAMPLES.find((e) => e.name === name)!.build);
  world.run(seconds);
  return [...world.entities.values()];
}

test("the first line carries everything to the output", () => {
  const output = run("First line", 15).find((e) => e.proto === "PlumbingOutput")!;
  assert.deepEqual(output.solution("output").contents, [{ id: "Water", amount: 10000 }]);
});

test("the pill line presses pure inaprovaline", () => {
  const press = run("Inaprovaline pills", 120).find((e) => e.press)!.press!;
  assert.ok(press.made.length >= 5, `${press.made.length} pills`);
  for (const pill of press.made) assert.deepEqual(pill.contents.contents, [{ id: "Inaprovaline", amount: 1500 }]);
});

test("every example names its author", () => {
  for (const example of EXAMPLES) assert.ok(example.author.trim(), example.name);
});

const SETS: Record<string, string[]> = {
  "Bicaridine and dermaline": ["Bicaridine", "Dermaline"],
  "Brutes only": ["Bicaridine", "Lacerinol", "Puncturase"],
  "Burns only": ["Dermaline", "Insuzine", "Leporazine", "Pyrazine"],
  "Cryoxadone": ["Cryoxadone"],
  "Full set without filters": ["Bicaridine", "Dermaline", "DexalinPlus", "Inaprovaline", "Insuzine", "Lacerinol", "Leporazine", "Puncturase", "Pyrazine"],
  "Compact set with a filter": ["Bicaridine", "Dermaline", "DexalinPlus", "Insuzine", "Lacerinol", "Leporazine", "Puncturase", "Pyrazine"],
  "Ten reactors": ["Amoxla", "Bicaridine", "Dermaline", "DexalinPlus", "Inaprovaline", "Insuzine", "Lacerinol", "Leporazine", "Puncturase", "Pyrazine"],
};
for (const [name, medicines] of Object.entries(SETS)) {
  test(`${name}: the dispenser fills up with every medicine and nothing else`, () => {
    const { contents } = run(name, 600).find((e) => e.proto === "PlumbingSmartDispenser")!.solution("fridge");
    assert.deepEqual(contents.map((q) => q.id).sort(), medicines);
    for (const { id, amount } of contents) assert.equal(amount, 24000, id);
  });
}
