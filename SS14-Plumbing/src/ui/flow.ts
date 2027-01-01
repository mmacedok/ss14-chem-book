/** Follows the chemicals: what moved where, along which ducts, and what became of it. */
import { reagents, type Reaction } from "../engine/data.ts";
import type { Entity } from "../engine/entity.ts";
import { mul, type Cents } from "../engine/fixed.ts";
import type { PlumbingNode } from "../engine/nodes.ts";
import { SECOND, type Trace, type World } from "../engine/world.ts";
import { units } from "./dom.ts";
import { labelsOf } from "./explain.ts";

/** Seconds a transfer is shown for. In the game it is instant: a duct never holds anything. */
const FLIGHT = 1.5;
/** Seconds between the chemicals of one transfer, so each one can be seen */
const APART = 0.16;
const LOG_LENGTH = 200;

type Point = [x: number, y: number];
export interface Drop { id: string; amount: Cents; path: Point[]; since: number; alone: boolean }
/** A stretch between two tiles, and every chemical that went through it */
export interface Stretch { from: Point; to: Point; ids: Set<string> }
export interface Step { time: number; id: string; text: string; x: number; y: number }
/** One line of a chemical's story, adding up as it repeats */
export interface Leg { text: string; amount: Cents; x: number; y: number }

const at = (e: { x: number; y: number }): string => `${e.x},${e.y}`;
const names = (ids: string[]): string => ids.map((id) => reagents[id].name).join(" + ");

/** Ducts of the second and third layer are drawn a little up and right, or down and left. */
function pointOf({ owner, layer }: PlumbingNode): Point {
  const shift = !owner.isDuct || layer === 0 ? 0 : (layer === 1 ? 4 : -4) / 32;
  return [owner.x + shift, owner.y + shift];
}

/** The shortest way through the ducts from an outlet to an inlet. */
export function route(from: PlumbingNode, to: PlumbingNode): Point[] {
  const before = new Map<PlumbingNode, PlumbingNode | null>([[from, null]]);
  const queue = [from];
  for (let node = queue.shift(); node && node !== to; node = queue.shift()) {
    for (const next of node.reachable) {
      if (before.has(next)) continue;
      before.set(next, node);
      queue.push(next);
    }
  }
  const path: Point[] = [];
  for (let node: PlumbingNode | null | undefined = before.has(to) ? to : null; node; node = before.get(node)) path.unshift(pointOf(node));
  return path;
}

export class Flow {
  /** Is the panel open? It keeps track either way. */
  open = false;
  /** Lessons always show the chemicals moving on the map. */
  inLesson = false;
  /** The one chemical to follow, or all of them */
  focus: string | null = null;
  drops: Drop[] = [];
  readonly stretches = new Map<string, Stretch>();
  readonly steps: Step[] = [];
  readonly legs = new Map<string, Map<string, Leg>>();
  /** Who took each chemical, by the machine it came from */
  readonly taken = new Map<Entity, Map<string, Map<Entity, Cents>>>();
  /** When each machine last took or gave something */
  readonly lastBusy = new Map<Entity, number>();
  /** What each reactor made, and what each press put in a pill besides its main chemical */
  readonly impurities = new Map<Entity, Set<string>>();
  since = 0;
  private world: World;

  constructor(world: World) {
    this.world = world;
    this.watch(world);
  }

  /** Forgets everything and starts following this world. */
  watch(world: World): void {
    this.world.trace = null;
    this.world = world;
    world.trace = (step) => this.record(step);
    this.drops = [];
    this.steps.length = 0;
    this.since = world.time / SECOND;
    for (const kept of [this.stretches, this.legs, this.taken, this.lastBusy, this.impurities]) kept.clear();
  }

  /** The ducts changed, so the lines painted over them may no longer be true. */
  forgetRoutes(): void {
    this.drops = [];
    this.stretches.clear();
  }

  /** Is it drawn on the map? */
  get shown(): boolean {
    return this.open || this.inLesson;
  }

  get seen(): string[] {
    return [...this.legs.keys()];
  }

  poured(entity: Entity, id: string, amount: Cents): void {
    this.tell(entity, id, amount, `poured into the ${this.label(entity)}`, "in");
  }

  private label(entity: Entity): string {
    return labelsOf(this.world).get(entity) ?? entity.def.name;
  }

  /** Adds to a chemical's story, and to the log if it is worth a line there. */
  private tell(place: { x: number; y: number }, id: string, amount: Cents, text: string, key: string, logged = true): void {
    let legs = this.legs.get(id);
    if (!legs) this.legs.set(id, legs = new Map());
    const leg = legs.get(`${key} ${at(place)}`);
    if (leg) leg.amount += amount;
    else legs.set(`${key} ${at(place)}`, { text, amount, x: place.x, y: place.y });
    if (!logged) return;
    this.steps.push({ time: this.world.time / SECOND, id, text: `${units(amount)}u ${reagents[id].name} ${text}`, x: place.x, y: place.y });
    if (this.steps.length > LOG_LENGTH) this.steps.shift();
  }

  private record(step: Trace): void {
    if (step.kind === "moved") this.moved(step);
    else if (step.kind === "made") this.tell(step.at, step.id, step.amount, `made by the ${this.label(step.at)}`, "made", false);
    else if (step.kind === "gone") {
      this.tell(step.at, step.id, step.amount, step.how === "lost" ? `lost: the ${this.label(step.at)} had no room left` : `destroyed by the ${this.label(step.at)}`, step.how);
    } else if (step.kind === "pressed") {
      for (const { id, amount } of step.contents) this.tell(step.at, id, amount, `pressed by the ${this.label(step.at)}`, "pressed");
      if (step.contents.length > 1) this.impurities.set(step.at, new Set([...(this.impurities.get(step.at) ?? []), ...step.contents.map((q) => q.id)]));
    } else this.reacted(step.at, step.reaction, step.units);
  }

  private reacted(place: { x: number; y: number }, reaction: Reaction, times: Cents): void {
    const machine = this.world.at(place.x, place.y).find((e) => !e.isDuct);
    const where = machine ? `in the ${this.label(machine)}` : "on the floor";
    const used = reaction.reactants.filter((r) => !r.catalyst);
    for (const { id, amount } of used) {
      this.tell(place, id, mul(times, amount), `turned into ${names(reaction.products.map((p) => p.id)) || "nothing"} ${where}`, `used ${reaction.id}`);
    }
    for (const { id, amount } of reaction.products) {
      this.tell(place, id, mul(amount, times), `made from ${names(used.map((r) => r.id))} ${where}`, `made ${reaction.id}`);
    }
  }

  private moved({ from, outlet, to, inlet, id, amount }: Extract<Trace, { kind: "moved" }>): void {
    this.tell(to, id, amount, `went from the ${this.label(from)} to the ${this.label(to)}`, `from ${from.id}`);
    this.lastBusy.set(from, this.world.time).set(to, this.world.time);
    let byId = this.taken.get(from);
    if (!byId) this.taken.set(from, byId = new Map());
    let byTaker = byId.get(id);
    if (!byTaker) byId.set(id, byTaker = new Map());
    byTaker.set(to, (byTaker.get(to) ?? 0) + amount);

    const node = (entity: Entity, name: string) => entity.nodes.find((n) => n.name === name)!;
    const path = route(node(from, outlet), node(to, inlet));
    if (path.length < 2) return;
    for (let i = 1; i < path.length; i++) {
      const key = `${path[i - 1]} ${path[i]}`;
      const stretch = this.stretches.get(key);
      if (stretch) stretch.ids.add(id);
      else this.stretches.set(key, { from: path[i - 1], to: path[i], ids: new Set([id]) });
    }
    const now = this.world.time / SECOND;
    const together = this.drops.filter((d) => d.path[0] + "" === path[0] + "" && d.path.at(-1) + "" === path.at(-1) + "" && d.since >= now);
    for (const drop of together) drop.alone = false;
    this.drops.push({ id, amount, path, since: now + together.length * APART, alone: together.length === 0 });
  }

  /** The chemicals on their way at this moment, and where each one is. */
  flying(now: number): { drop: Drop; x: number; y: number }[] {
    this.drops = this.drops.filter((d) => now < d.since + FLIGHT);
    return this.drops.filter((d) => now >= d.since).map((drop) => {
      const progress = ((now - drop.since) / FLIGHT) * (drop.path.length - 1);
      const i = Math.min(Math.floor(progress), drop.path.length - 2);
      const [[ax, ay], [bx, by]] = [drop.path[i], drop.path[i + 1]];
      return { drop, x: ax + (bx - ax) * (progress - i), y: ay + (by - ay) * (progress - i) };
    });
  }
}
