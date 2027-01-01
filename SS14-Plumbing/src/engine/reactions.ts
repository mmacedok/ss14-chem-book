import { compareReactions, reactions, type Effect, type Reaction } from "./data.ts";
import { div, mul, toFloat, type Cents } from "./fixed.ts";
import { ROOM_TEMPERATURE, type Solution } from "./solution.ts";

const f32 = Math.fround;
const MAX_ITERATIONS = 20;
const MAX_VALUE = 0x7fffffff;

/** Told about the reactions in a solution, and about effects that act on the world: explosions, foam, gas, items. */
export interface Watch {
  effect(effect: Effect, scale: number, reaction: Reaction): void;
  reacted(reaction: Reaction, units: Cents): void;
}
const nobody: Watch = { effect() {}, reacted() {} };

const byFirstReactant = new Map<string, Reaction[]>();
const byAnyReactant = new Map<string, Reaction[]>();
for (const reaction of reactions) {
  reaction.reactants.forEach(({ id }, i) => {
    for (const map of i === 0 ? [byFirstReactant, byAnyReactant] : [byAnyReactant]) {
      if (!map.has(id)) map.set(id, []);
      map.get(id)!.push(reaction);
    }
  });
}

/** How a solution is being mixed: "Centrifuge", "Electrolysis", "Stir" or "Shake". Nothing that only holds it mixes it. */
export type Mixing = readonly string[];

/** How many times the reaction can happen, 0 when it can't. */
function unitReactions(solution: Solution, reaction: Reaction, mixing: Mixing): Cents {
  if (solution.temperature < reaction.minTemp || solution.temperature > reaction.maxTemp) return 0;
  if (reaction.mixer?.some((way) => !mixing.includes(way))) return 0;
  let lowest = MAX_VALUE;
  for (const { id, amount, catalyst } of reaction.reactants) {
    const present = solution.amountOf(id);
    if (present <= 0) return 0;
    if (catalyst) {
      if (reaction.quantized && present < amount) return 0;
      continue;
    }
    lowest = Math.min(lowest, div(present, amount));
  }
  return reaction.quantized ? Math.trunc(lowest / 100) * 100 : lowest;
}

function perform(solution: Solution, reaction: Reaction, units: Cents, watch: Watch): void {
  const energy = f32(solution.getHeatCapacity() * solution.temperature);
  for (const { id, amount, catalyst } of reaction.reactants) {
    if (!catalyst) solution.remove(id, mul(units, amount));
  }
  for (const { id, amount } of reaction.products) solution.add(id, mul(amount, units));
  if (reaction.conserveEnergy) {
    const capacity = solution.getHeatCapacity();
    if (capacity > 0) solution.temperature = f32(energy / capacity);
  }
  watch.reacted(reaction, units);
  for (const effect of reaction.effects) applyEffect(solution, effect, toFloat(units), reaction, watch);
}

function applyEffect(solution: Solution, effect: Effect, scale: number, reaction: Reaction, watch: Watch): void {
  if (scale < Number(effect.minScale ?? 0)) return;
  if (effect.scaling === false) scale = Math.min(scale, 1);
  if (effect["!type"] !== "AdjustSolutionThermalEnergy") return watch.effect(effect, scale, reaction);
  const delta = f32(scale * f32(Number(effect.delta)));
  const min = Number(effect.minTemp ?? 0);
  const max = Number(effect.maxTemp ?? Infinity);
  if (delta === 0 || (delta > 0 && solution.temperature >= max) || (delta < 0 && solution.temperature <= min)) return;
  const change = f32(delta / solution.getHeatCapacity());
  solution.temperature = Math.min(Math.max(f32(solution.temperature + change), min), max);
  // The game runs AddThermalEnergyClamped here, which updates the chemicals again.
  updateChemicals(solution, watch);
}

/** ChemicalReactionSystem.FullyReactSolution. Returns whether anything reacted. */
export function fullyReact(solution: Solution, watch: Watch = nobody, mixing: Mixing = []): boolean {
  const pending = new Set<Reaction>();
  for (const { id } of solution.contents) for (const r of byFirstReactant.get(id) ?? []) pending.add(r);
  let occurred = false;
  for (let i = 0; i < MAX_ITERATIONS; i++) {
    let units = 0;
    const next = [...pending].sort(compareReactions).find((r) => (units = unitReactions(solution, r, mixing)) > 0);
    if (!next) break;
    perform(solution, next, units, watch);
    occurred = true;
    for (const { id } of next.products) for (const r of byAnyReactant.get(id) ?? []) pending.add(r);
  }
  return occurred;
}

/** SharedSolutionContainerSystem.UpdateChemicals: react, then lose whatever no longer fits. */
export function updateChemicals(solution: Solution, watch: Watch = nobody, mixing: Mixing = []): void {
  if (solution.canReact) fullyReact(solution, watch, mixing);
  const overflow = solution.volume - solution.maxVolume;
  if (overflow > 0) solution.split(overflow);
}

/** TryAddReagent. Returns how much fit. */
export function addReagent(solution: Solution, id: string, amount: Cents, watch: Watch = nobody): Cents {
  const accepted = Math.min(amount, solution.available);
  if (accepted <= 0) return 0;
  solution.add(id, accepted);
  updateChemicals(solution, watch);
  return accepted;
}

/** TryAddSolution: all or nothing. */
export function addWhole(solution: Solution, other: Solution, watch: Watch = nobody): boolean {
  if (other.volume === 0) return true;
  if (other.volume > solution.available) return false;
  solution.addSolution(other);
  updateChemicals(solution, watch);
  return true;
}

export function addThermalEnergy(solution: Solution, energy: number, watch: Watch = nobody): void {
  if (energy === 0) return;
  const capacity = solution.getHeatCapacity();
  if (capacity !== 0) solution.temperature = f32(solution.temperature + f32(energy / capacity));
  updateChemicals(solution, watch);
}

export { ROOM_TEMPERATURE };
