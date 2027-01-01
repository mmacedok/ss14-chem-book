import assert from "node:assert/strict";
import { test } from "node:test";
import { div, fromDouble, fromFloat, mul } from "../src/engine/fixed.ts";
import { fullyReact, updateChemicals } from "../src/engine/reactions.ts";
import { SlotMap } from "../src/engine/slotmap.ts";
import { solutionOf, type Solution } from "../src/engine/solution.ts";

const mix = (max: number, contents: Record<string, number>, temperature = 293.15): Solution => {
  const s = solutionOf(max, true);
  for (const [id, units] of Object.entries(contents)) s.add(id, fromDouble(units));
  s.temperature = Math.fround(temperature);
  return s;
};
const units = (s: Solution) => s.contents.map((q) => [q.id, q.amount / 100]);

test("amounts truncate to hundredths and multiply in 32 bits", () => {
  assert.equal(fromFloat(0.999), 99);
  assert.equal(fromFloat(1.005), 100);
  assert.equal(fromFloat(1.015), 101);
  assert.equal(fromFloat(-1.005), -100);
  assert.equal(div(100, 300), 33);
  assert.equal(mul(3, 50), 1);
  assert.equal(mul(50000, 50000), -17949672);
});

test("splitting comes out reversed and the first reagent takes the rounding", () => {
  const s = mix(100, { Water: 1, Carbon: 1, Iron: 1 });
  assert.deepEqual(units(s.split(100)), [["Iron", 0.33], ["Carbon", 0.33], ["Water", 0.34]]);
  assert.deepEqual(units(s), [["Water", 0.66], ["Carbon", 0.67], ["Iron", 0.67]]);
});

test("a trace of catalyst is enough, and overflow can wash it away", () => {
  const s = mix(12, { Oxygen: 10, Plasma: 0.01 });
  updateChemicals(s);
  assert.deepEqual(units(s), [["Dexalin", 12]]);
});

test("ammonia cools itself down", () => {
  const s = mix(100, { Hydrogen: 3, Nitrogen: 1 }, 370);
  assert.equal(fullyReact(s), true);
  assert.deepEqual(units(s), [["Ammonia", 4]]);
  assert.ok(Math.abs(s.temperature - 346.93) < 0.001);
});

test("reactions run by priority and report their effects", () => {
  const s = mix(100, { Water: 5, Potassium: 5, Phosphorus: 5, Sugar: 5 });
  const effects: [string, number][] = [];
  fullyReact(s, { effect: (effect, scale) => void effects.push([effect["!type"], scale]), reacted() {} });
  assert.deepEqual(effects, [["Explosion", 5]]);
  assert.deepEqual(units(s).sort(), [["Phosphorus", 5], ["Sugar", 5]]);
});

test("quantized reactions need the whole catalyst", () => {
  assert.equal(fullyReact(mix(200, { Milk: 95, Enzyme: 4.99 })), false);
  const s = mix(200, { Milk: 95, Enzyme: 5 });
  assert.equal(fullyReact(s), true);
  assert.deepEqual(units(s), [["Milk", 15], ["Enzyme", 5]]);
});

test("a removed key's place goes to the next new one", () => {
  const m = new SlotMap<number>();
  m.set("a", 1);
  m.set("b", 2);
  m.delete("a");
  m.set("c", 3);
  assert.deepEqual([...m], [["c", 3], ["b", 2]]);
});
