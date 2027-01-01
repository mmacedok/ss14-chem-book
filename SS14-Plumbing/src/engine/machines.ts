/** What each machine does on its update. Ported from Content.Server/_Starlight/Plumbing/EntitySystems. */
import { gases } from "./data.ts";
import type { Entity } from "./entity.ts";
import { fromDouble, fromInt, toFloat, type Cents } from "./fixed.ts";
import type { Net } from "./nodes.ts";
import { addReagent, addThermalEnergy, addWhole, fullyReact, ROOM_TEMPERATURE, updateChemicals } from "./reactions.ts";
import type { Solution } from "./solution.ts";
import type { World } from "./world.ts";

const f32 = Math.fround;
const TEMPERATURE_TOLERANCE = 0.5;
const HEAT_POWER = 500; // watts
export const MAX_PILLS_ON_TILE = 30;

export interface Source { owner: Entity; node: string }

export function outletsOf(net: Net, puller: Entity): Source[] {
  const found: Source[] = [];
  for (const { owner, name } of net.nodes) {
    const entity = owner as Entity;
    if (entity !== puller && entity.outlet?.enabled && entity.outlet.names.includes(name)) found.push({ owner: entity, node: name });
  }
  return found;
}

/** Moves a reagent and hands back what did not fit. */
function move(world: World, { owner, node }: Source, puller: Entity, inlet: string, to: Solution, id: string, amount: Cents): Cents {
  const from = owner.outletSolution(node);
  const pulled = from.remove(id, amount);
  if (pulled <= 0) return 0;
  updateChemicals(from, world.watch(owner));
  const added = addReagent(to, id, pulled);
  if (pulled > added) addReagent(from, id, pulled - added);
  if (added > 0) world.trace?.({ kind: "moved", from: owner, outlet: node, to: puller, inlet, id, amount: added });
  return added;
}

/** PullFromNetwork and PullFromNetworkSplit: take anything, outlet by outlet, `pick` choosing where it lands. */
function pull(
  world: World, puller: Entity, inlet: string, limit: Cents, start: number, pick: (id: string) => Solution,
): [pulled: Cents, next: number] {
  const net = netOf(puller, inlet);
  const sources = net ? outletsOf(net, puller) : [];
  if (limit <= 0 || !sources.length) return [0, start];
  const first = start % sources.length;
  let remaining = limit;
  for (let i = 0; i < sources.length && remaining > 0; i++) {
    const source = sources[(first + i) % sources.length];
    const { owner, node } = source;
    const offered = owner.outletSolution(node).contents.filter((q) => owner.allowsPull(node, q.id)).map((q) => ({ ...q }));
    for (const { id, amount } of offered) {
      if (remaining <= 0) break;
      const to = pick(id);
      const wanted = puller.roomFor(id, Math.min(amount, remaining, to.available));
      if (wanted > 0) remaining -= move(world, source, puller, inlet, to, id, wanted);
    }
  }
  return [limit - remaining, (first + 1) % sources.length];
}

/** PullSpecificReagents: one reagent at a time, always from the first outlets of the network. */
function pullSpecific(
  world: World, puller: Entity, inlet: string, to: Solution, needs: Iterable<[string, Cents]>, limit: Cents,
): Cents {
  const net = netOf(puller, inlet);
  const sources = net ? outletsOf(net, puller) : [];
  const total = Math.min(limit, to.available);
  let remaining = total;
  for (const [id, need] of needs) {
    let missing = need;
    for (const source of sources) {
      if (remaining <= 0 || missing <= 0) break;
      const { owner, node } = source;
      const present = owner.outletSolution(node).amountOf(id);
      if (present <= 0 || !owner.allowsPull(node, id)) continue;
      const moved = move(world, source, puller, inlet, to, id, Math.min(present, missing, remaining));
      missing -= moved;
      remaining -= moved;
    }
  }
  return Math.max(0, total - remaining);
}

const netOf = (entity: Entity, node: string): Net | null => entity.nodes.find((n) => n.name === node)?.net ?? null;

function updateInlet(entity: Entity, world: World): void {
  const inlet = entity.inlet!;
  if (entity.press?.mixing || entity.filter || entity.inline) return;
  const to = entity.solution(inlet.solution);
  let remaining = inlet.transfer;
  for (const name of inlet.names) {
    if (remaining <= 0 || to.available <= 0) break;
    const [pulled, next] = pull(world, entity, name, Math.min(remaining, to.available), inlet.roundRobin.get(name) ?? 0, () => to);
    inlet.roundRobin.set(name, next);
    remaining -= pulled;
  }
}

function updateFilter(entity: Entity, world: World): void {
  const { filter, inlet } = entity as Required<Entity>;
  const filtered = entity.solution("bufferFiltered");
  const rest = entity.solution("buffer");
  let remaining = inlet.transfer;
  for (const name of inlet.names) {
    if (remaining <= 0 || (filtered.available <= 0 && rest.available <= 0)) break;
    const [pulled, next] = pull(world, entity, name, remaining, inlet.roundRobin.get(name) ?? 0, (id) =>
      filter.enabled && filter.reagents.has(id) ? filtered : rest);
    inlet.roundRobin.set(name, next);
    remaining -= pulled;
  }
  entity.running = remaining < inlet.transfer;
}

const INLINE_CAPACITY = fromInt(10);

function updateInline(entity: Entity, world: World): void {
  const { inline, inlet } = entity as Required<Entity>;
  const to = entity.solution(inlet.solution);
  entity.running = false;
  if (!inline.enabled || !inline.reagents.size || to.available <= 0) return;
  const sorted = [...inline.reagents].sort((a, b) => (a < b ? -1 : 1));
  const start = inline.roundRobin % sorted.length;
  inline.roundRobin = (start + 1) % sorted.length;
  const needs = [...sorted.slice(start), ...sorted.slice(0, start)]
    .map((id): [string, Cents] => [id, INLINE_CAPACITY - to.amountOf(id)])
    .filter(([, need]) => need > 0);
  entity.running = pullSpecific(world, entity, inlet.names[0], to, needs, inlet.transfer) > 0;
}

const REACTOR_TRANSFER = fromInt(20);

function updateReactor(entity: Entity, world: World): void {
  const reactor = entity.reactor!;
  const buffer = entity.solution("buffer");
  const output = entity.solution("output");
  const net = netOf(entity, "inlet");
  if (!reactor.enabled || output.available <= 0 || !reactor.targets.size || !net) return;
  const needs = [...reactor.targets]
    .map(([id, target]): [string, Cents] => [id, target - buffer.amountOf(id)])
    .filter(([, need]) => need > 0);
  if (needs.length) {
    entity.running = true;
    pullSpecific(world, entity, "inlet", buffer, needs, REACTOR_TRANSFER);
    return; // the targets were counted before pulling, so a full buffer waits for the next update
  }
  const near = () => Math.abs(f32(buffer.temperature - reactor.temperature)) <= TEMPERATURE_TOLERANCE;
  if (world.powered && !near()) {
    const most = HEAT_POWER * entity.interval!;
    const energy = f32(f32(reactor.temperature - buffer.temperature) * buffer.getHeatCapacity());
    if (buffer.getHeatCapacity() > 0) addThermalEnergy(buffer, Math.min(Math.max(energy, -most), most));
  }
  if (!near()) return;
  const reacted = fullyReact(buffer, world.watch(entity));
  for (const { id, amount } of buffer.contents.filter((q) => !reactor.targets.has(q.id)).map((q) => ({ ...q }))) {
    buffer.remove(id, amount);
    updateChemicals(buffer);
    const lost = amount - addReagent(output, id, amount);
    if (lost > 0) world.trace?.({ kind: "gone", at: entity, id, amount: lost, how: "lost" });
  }
  if (reacted) {
    buffer.temperature = ROOM_TEMPERATURE;
    updateChemicals(buffer);
    entity.running = false;
  }
}

/** MathF.Round: halves go to the even number. */
const roundEven = (value: number): number => {
  const floor = Math.floor(value);
  const rest = value - floor;
  return rest < 0.5 ? floor : rest > 0.5 ? floor + 1 : floor + (floor % 2);
};

export function mixTargets(press: { east: number; west: number; dosage: number }): { east: Cents; west: Cents } {
  const share = f32(f32(press.east) / f32(f32(press.east) + f32(press.west)));
  const east = fromInt(roundEven(f32(share * press.dosage)));
  return { east, west: fromInt(press.dosage) - east };
}

function pullMix(entity: Entity, world: World): void {
  const press = entity.press!;
  const buffer = entity.solution("buffer");
  if (press.east + press.west <= 0 || buffer.volume >= fromInt(press.dosage)) return;
  const targets = mixTargets(press);
  const sides = [
    { ratio: press.east, target: targets.east, staging: entity.solution("stagingEast"), node: "mixingInletEast" },
    { ratio: press.west, target: targets.west, staging: entity.solution("stagingWest"), node: "mixingInletWest" },
  ];
  for (const { ratio, target, staging, node } of sides) {
    if (ratio <= 0 || staging.volume >= target) continue;
    pull(world, entity, node, Math.min(target - staging.volume, staging.available), 0, () => staging);
  }
  if (sides.some(({ ratio, target, staging }) => ratio > 0 && staging.volume < target)) return;
  for (const { staging } of sides) if (staging.volume > 0) addWhole(buffer, staging.split(staging.volume));
}

function updatePress(entity: Entity, world: World): void {
  const press = entity.press!;
  entity.running = false;
  if (!press.enabled) return;
  if (press.mixing) pullMix(entity, world);
  const buffer = entity.solution("buffer");
  const dosage = fromInt(press.dosage);
  // Like the game, this never asks whether the machine has power.
  if (buffer.volume < dosage || press.made.length >= MAX_PILLS_ON_TILE) return;
  const contents = buffer.split(dosage);
  press.made.push({ patch: press.patches, type: press.pillType, label: press.label, contents });
  world.trace?.({ kind: "pressed", at: entity, contents: contents.contents });
  entity.running = true;
}

function updateSynthesizer(entity: Entity, world: World): void {
  const synth = entity.synth!;
  const buffer = entity.solution("buffer");
  entity.running = buffer.volume > 0;
  if (!synth.enabled || synth.selected === null || buffer.available <= 0) return;
  const cost = synth.costs[synth.selected];
  let amount = buffer.available;
  let energy = f32(cost * toFloat(amount));
  if (world.batteryCharge(synth) < energy) {
    // The game looks at the charge left after the last use here, not at what was recharged since.
    const affordable = fromInt(Math.trunc(f32(synth.battery.charge / cost)));
    if (synth.battery.charge <= 0 || affordable <= 0) return;
    amount = Math.min(amount, affordable);
    energy = f32(cost * toFloat(amount));
  }
  if (!world.useBattery(synth, energy)) return;
  addReagent(buffer, synth.selected, amount);
  world.trace?.({ kind: "made", at: entity, id: synth.selected, amount });
  entity.running = buffer.volume > 0;
}

/** The sandbox's pipe behind a condenser always holds this much gas and never runs out. */
export const PIPE_MOLES = 700;
const REAGENT_PER_MOLE = 0.2137;
const HEAT_SCALE = 8;

/** GasCondenserSystem: its power draw cools some of the pipe's gas into the tank. The fuller the pipe, the slower. */
export function condensedPerSecond(entity: Entity, gas: string): number {
  const moles = entity.def.comps.ApcPowerReceiver!.powerLoad / (0.8 * PIPE_MOLES * gases[gas].heat / HEAT_SCALE);
  return moles * REAGENT_PER_MOLE;
}

function updateCondenser(entity: Entity, world: World): void {
  const { enabled, gas } = entity.condenser!;
  const tank = entity.solution("tank");
  entity.running = false;
  if (!enabled || !world.powered || gas === null || tank.available <= 0) return;
  const id = gases[gas].reagent;
  const amount = addReagent(tank, id, Math.min(fromDouble(condensedPerSecond(entity, gas)), tank.available), world.watch(entity));
  if (amount <= 0) return;
  world.trace?.({ kind: "made", at: entity, id, amount });
  entity.running = true;
}

/** One PlumbingDeviceUpdateEvent. */
export function updateDevice(entity: Entity, world: World): void {
  if (entity.drain) entity.running = entity.solution("drainBuffer").volume > 0; // looked at before pulling
  if (entity.inlet) updateInlet(entity, world);
  if (entity.filter) updateFilter(entity, world);
  if (entity.inline) updateInline(entity, world);
  if (entity.reactor) updateReactor(entity, world);
  if (entity.press) updatePress(entity, world);
  if (entity.synth) updateSynthesizer(entity, world);
  if (entity.condenser) updateCondenser(entity, world);
}

const DRAIN_RANGE = 2.5;
const PUDDLE_HALF_SIZE = 0.4;
const DRAINED_PER_SECOND = 6;

/** DrainSystem.Update for one drain, once a second. */
export function updateDrain(entity: Entity, world: World): void {
  const drain = entity.drain!;
  const buffer = entity.solution("drainBuffer");
  if (buffer.volume <= 0 && !drain.auto) return;
  for (const { id, amount } of buffer.split(fromDouble(drain.destroyed)).contents) {
    world.trace?.({ kind: "gone", at: entity, id, amount, how: "destroyed" });
  }
  updateChemicals(buffer);
  if (!drain.auto) return;
  const gap = (a: number, b: number) => Math.max(0, Math.abs(a - b) - PUDDLE_HALF_SIZE);
  const puddles = world.puddles.list.filter((p) => Math.hypot(gap(p.x, entity.x), gap(p.y, entity.y)) <= DRAIN_RANGE);
  world.shuffle(puddles, "drained");
  const share = fromDouble(DRAINED_PER_SECOND / puddles.length);
  for (const puddle of puddles) {
    buffer.addSolution(puddle.solution.split(Math.min(share, puddle.solution.volume, buffer.available)));
    world.puddles.changed(puddle);
    if (puddle.solution.volume <= 0) puddle.gone = true;
  }
  updateChemicals(buffer, world.watch(entity));
}
