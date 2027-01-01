import { entities, reagents, type Effect, type Reaction } from "./data.ts";
import { Entity, type Battery } from "./entity.ts";
import { powerLost, updateBench } from "./bench.ts";
import { type Cents } from "./fixed.ts";
import { updateDevice, updateDrain } from "./machines.ts";
import { LAYER_NAMES } from "./rpld.ts";
import { NodeGraph, type PlumbingNode } from "./nodes.ts";
import { Puddles } from "./puddles.ts";
import { addReagent, addWhole, updateChemicals, type Watch } from "./reactions.ts";
import type { Site } from "./site.ts";
import type { Quantity, Solution } from "./solution.ts";

const f32 = Math.fround;
/** Times are in .NET ticks. At 30 updates a second one game tick is cut down to 333333 of them. */
export const SECOND = 10_000_000;
export const TICK = 333_333;
export const TICKS_PER_SECOND = 30;

/** Something a reaction does to the room, and where. */
export interface WorldEvent { x: number; y: number; effect: Effect; scale: number; reaction: string }
export interface Place { x: number; y: number }
/** What happened to the reagents, for whoever wants to follow them */
export type Trace =
  | { kind: "moved"; from: Entity; outlet: string; to: Entity; inlet: string; id: string; amount: Cents }
  | { kind: "made"; at: Entity; id: string; amount: Cents }
  | { kind: "reacted"; at: Place; reaction: Reaction; units: Cents }
  | { kind: "pressed"; at: Entity; contents: Quantity[] }
  | { kind: "gone"; at: Entity; id: string; amount: Cents; how: "destroyed" | "lost" };
/** The tiles that have a floor, both ends included. */
export interface Area { left: number; right: number; bottom: number; top: number }
/** Everything the game decides by chance or leaves in no fixed order */
export type Shuffled = "machines" | "spreaders" | "tiles" | "drained";

/** A container in the player's hand. */
export interface Held { name: string; solution: Solution; transfer: Cents | null }

export class World {
  time = 0;
  /** Is there an APC? Some machines never ask. */
  powered = true;
  readonly entities = new Map<number, Entity>();
  readonly puddles = new Puddles(this);
  readonly floor: Area;
  /** The station around it, if it isn't an empty floor */
  readonly site: Site | null;
  readonly events: WorldEvent[] = [];
  readonly random: () => number;
  trace: ((step: Trace) => void) | null = null;
  private nextId = 1;
  private readonly tiles = new Map<string, Entity[]>();
  readonly graph = new NodeGraph((x, y) => this.tiles.get(`${x},${y}`) ?? []);

  constructor(floor: Area, random: () => number = Math.random, site: Site | null = null) {
    this.floor = floor;
    this.site = site;
    this.random = random;
  }

  hasFloor(x: number, y: number): boolean {
    const { left, right, bottom, top } = this.floor;
    return x >= left && x <= right && y >= bottom && y <= top && (this.site?.hasFloor(x, y) ?? true);
  }

  /** Can liquid be on this tile? */
  isOpen(x: number, y: number): boolean {
    return this.hasFloor(x, y) && !this.site?.isWall(x, y);
  }

  /** Anchored entities on a tile, oldest first. */
  at(x: number, y: number): readonly Entity[] {
    return this.tiles.get(`${x},${y}`) ?? [];
  }

  /** Everything on a tile, loose ducts included. */
  allAt(x: number, y: number): Entity[] {
    return [...this.entities.values()].filter((e) => e.x === x && e.y === y);
  }

  spawn(proto: string, x: number, y: number, turns = 0, saved?: object, anchored = true): Entity {
    const entity = new Entity(this.nextId++, proto, x, y, turns);
    entity.anchored = anchored;
    if (saved) entity.restore(saved);
    for (const { battery } of this.batteries(entity)) battery.updated = this.time;
    if (entity.drain) entity.drain.next = this.time + Math.floor(this.random() * SECOND);
    this.entities.set(entity.id, entity);
    if (entity.anchored) {
      const key = `${x},${y}`;
      this.tiles.set(key, [...(this.tiles.get(key) ?? []), entity]);
      for (const node of entity.nodes) this.graph.queueReflood(node);
    }
    return entity;
  }

  remove(entity: Entity): void {
    if (!this.entities.delete(entity.id)) return;
    const key = `${entity.x},${entity.y}`;
    this.tiles.set(key, this.at(entity.x, entity.y).filter((e) => e !== entity));
    for (const node of entity.nodes) {
      node.deleting = true;
      this.graph.queueRemove(node);
    }
  }

  rotate(entity: Entity, turns: number): void {
    if (entity.def.comps.Transform?.noRot) return;
    entity.turns = (((entity.turns + turns) % 4) + 4) % 4;
    for (const node of entity.nodes) this.turnNode(node, entity.turns);
  }

  /** What a screwdriver does to a duct. Returns false when it no longer fits there and comes loose. */
  setLayer(duct: Entity, layer: number): boolean {
    duct.proto = duct.def.comps.AtmosPipeLayers!.alternativePrototypes[LAYER_NAMES[layer]];
    duct.def = entities[duct.proto];
    for (const node of duct.nodes) {
      node.layer = layer;
      this.graph.layerChanged(node);
    }
    const taken = this.at(duct.x, duct.y).some((e) => e !== duct
      && e.nodes.some((theirs) => duct.nodes.some((own) => own.layer === theirs.layer && (own.dir & theirs.dir) !== 0)));
    if (!duct.anchored || !taken) return true;
    duct.anchored = false;
    this.tiles.set(`${duct.x},${duct.y}`, this.at(duct.x, duct.y).filter((e) => e !== duct));
    for (const node of duct.nodes) this.graph.queueReflood(node);
    return false;
  }

  private turnNode(node: PlumbingNode, turns: number): void {
    const before = node.dir;
    node.turnTo(turns);
    if (node.dir !== before) this.graph.queueReflood(node);
  }

  /** One game tick. */
  tick(): void {
    this.graph.update();
    const due: Entity[] = [];
    for (const entity of this.entities.values()) {
      if (entity.interval !== null && entity.anchored && this.time >= entity.nextUpdate) due.push(entity);
    }
    this.shuffle(due, "machines");
    for (const entity of due) {
      entity.nextUpdate = this.time + entity.interval! * SECOND;
      updateDevice(entity, this);
    }
    for (const entity of this.entities.values()) if (entity.slots.size) updateBench(entity, this);
    this.puddles.updateSpreading();
    this.puddles.updateDrying();
    for (const entity of this.entities.values()) {
      if (!entity.drain || this.time < entity.drain.next) continue;
      entity.drain.next += SECOND;
      updateDrain(entity, this);
    }
    this.puddles.removeGone();
    this.time += TICK;
  }

  /** The game shuffles the machines so none of them always gets to pull first. */
  shuffle<T extends Place>(items: T[], _what: Shuffled): void {
    for (let n = items.length - 1; n > 0; n--) {
      const k = Math.floor(this.random() * (n + 1));
      [items[k], items[n]] = [items[n], items[k]];
    }
  }

  run(seconds: number): void {
    for (let i = 0; i < seconds * TICKS_PER_SECOND; i++) this.tick();
  }

  watch(at: Place): Watch {
    return {
      effect: (effect, scale, reaction) => void this.events.push({ x: at.x, y: at.y, effect, scale, reaction: reaction.id }),
      reacted: (reaction, units) => this.trace?.({ kind: "reacted", at, reaction, units }),
    };
  }

  // --- Batteries of synthesizers and dispensers: SharedBatterySystem ---

  private batteries({ synth, dispenser }: Entity): { battery: Battery }[] {
    return [synth, dispenser].filter((part) => part !== undefined);
  }

  batteryCharge({ battery }: { battery: Battery }): number {
    const gained = f32(((this.time - battery.updated) / SECOND) * battery.rate);
    return Math.min(Math.max(f32(battery.charge + gained), 0), battery.max);
  }

  useBattery(synth: { battery: Battery }, energy: number): boolean {
    const charge = this.batteryCharge(synth);
    if (energy > charge) return false;
    if (energy > 0) {
      synth.battery.charge = f32(charge - energy);
      synth.battery.updated = this.time;
    }
    return true;
  }

  setPowered(powered: boolean): void {
    this.powered = powered;
    for (const entity of this.entities.values()) {
      if (!powered) powerLost(entity);
      for (const part of this.batteries(entity)) {
        part.battery.charge = this.batteryCharge(part);
        part.battery.updated = this.time;
        part.battery.rate = powered ? entity.def.comps.Charger!.chargeRate : 0;
      }
    }
  }

  // --- What the player does by hand ---

  /** Uses a container on an input. Returns how much was poured. */
  pour(entity: Entity, held: Held): Cents {
    const into = entity.solution(entity.def.comps.PlumbingInput!.solutionName ?? "input");
    const amount = Math.min(held.solution.volume, held.transfer ?? Infinity, into.available);
    if (amount <= 0) return 0;
    addWhole(into, held.solution.split(amount));
    return amount;
  }

  /** Pours one container into another: as much as is set, as is left and as still fits. Whatever can react does. */
  transfer(from: Solution, to: Solution, most: Cents | null, at: Place): Cents {
    const amount = Math.min(from.volume, most ?? Infinity, to.available);
    if (amount <= 0) return 0;
    addWhole(to, from.split(amount), this.watch(at));
    return amount;
  }

  /** Stirs with a spoon or shakes with a shaker. */
  mix(solution: Solution, way: "Stir" | "Shake", at: Place): void {
    updateChemicals(solution, this.watch(at), [way]);
  }

  /** Uses a container on an output or sink. Returns how much was drawn. */
  draw(entity: Entity, held: Held): Cents {
    const from = entity.drawable()!;
    const amount = Math.min(from.volume, held.transfer ?? Infinity, held.solution.available);
    if (amount <= 0) return 0;
    addWhole(held.solution, from.split(amount), this.watch(entity));
    return amount;
  }

  /** Drags a container onto a sink, drain or disposal: everything that fits goes in. */
  dump(entity: Entity, held: Held): Cents {
    const into = entity.solution(entity.def.comps.DumpableSolution!.solution);
    const poured = held.solution.split(into.available);
    addWhole(into, poured, this.watch(entity));
    return poured.volume;
  }

  /** Takes a reagent out of the smart dispenser. */
  dispense(entity: Entity, reagent: string, held: Held, amount: Cents): Cents {
    const from = entity.solution("fridge");
    const taken = from.remove(reagent, Math.min(from.amountOf(reagent), held.solution.available, amount));
    addReagent(held.solution, reagent, taken, this.watch(entity));
    return taken;
  }

  /** Uses a plunger: everything inside ends up on the floor. */
  plunge(entity: Entity): Cents {
    let total = 0;
    for (const solution of entity.solutions.values()) {
      const spilled = solution.split(solution.volume);
      total += spilled.volume;
      this.puddles.spill(entity.x, entity.y, spilled);
    }
    return total;
  }

  // --- Machine windows ---

  /** Returns false when the filter already has its ten reagents. */
  addFilterReagent(entity: Entity, id: string): boolean {
    const list = (entity.filter ?? entity.inline)!.reagents;
    if (!reagents[id]) return false;
    if (!list.has(id) && list.size >= 10) return false;
    list.add(id);
    return true;
  }

  setFilterEnabled(entity: Entity, enabled: boolean): void {
    (entity.filter ?? entity.inline)!.enabled = enabled;
    if (entity.inline && !enabled) entity.running = false;
  }

  setReactorEnabled(entity: Entity, enabled: boolean): void {
    entity.reactor!.enabled = enabled;
    if (!enabled) entity.running = false;
  }

  /** Clamped to what the other targets leave free, and kept even when that is nothing. */
  setReactorTarget(entity: Entity, id: string, amount: Cents): void {
    const { targets } = entity.reactor!;
    if (!reagents[id]) return;
    if (amount <= 0) return targets.delete(id);
    let others = 0;
    for (const [other, quantity] of targets) if (other !== id) others += quantity;
    targets.set(id, Math.min(amount, Math.max(entity.solution("buffer").maxVolume - others, 0)));
  }

  setReactorTemperature(entity: Entity, kelvin: number): void {
    entity.reactor!.temperature = f32(Math.min(Math.max(kelvin, 2.7), 1000));
  }

  setMixRatio(entity: Entity, side: "east" | "west", ratio: number): void {
    const press = entity.press!;
    const value = f32(Math.min(Math.max(ratio, 0), 100));
    press[side] = value;
    press[side === "east" ? "west" : "east"] = f32(100 - value);
  }

  // --- Saving ---

  save(): object[] {
    return [...this.entities.values()].map((e) => e.save());
  }

  load(saved: any[]): void {
    for (const entity of [...this.entities.values()]) this.remove(entity);
    this.puddles.clear();
    this.events.length = 0;
    for (const s of saved) {
      this.restore(s);
      // One at a time, like somebody building: pieces that appear together can join in ways they otherwise wouldn't.
      this.graph.update();
    }
  }

  /** Puts back one piece from its saved form. */
  restore(saved: any): Entity {
    return this.spawn(saved.p, saved.x, saved.y, saved.r, saved);
  }
}
