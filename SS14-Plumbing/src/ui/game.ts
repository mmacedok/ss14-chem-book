/** The sandbox session: the world plus what the player holds, does and can undo. Knows nothing about the page. */
import { eject, insert, type Refusal } from "../engine/bench.ts";
import { entities, loc, maxCharges, recipes, vessels, type Machine, type Recipe, type VesselKind } from "../engine/data.ts";
import type { Entity } from "../engine/entity.ts";
import { fromInt } from "../engine/fixed.ts";
import { Placer } from "../engine/placer.ts";
import { addReagent } from "../engine/reactions.ts";
import { LAYER_NAMES, Rpld } from "../engine/rpld.ts";
import { solutionOf, type Solution } from "../engine/solution.ts";
import { Site } from "../engine/site.ts";
import { accepts, Vessel } from "../engine/vessels.ts";
import { SECOND, TICK, TICKS_PER_SECOND, World, type Held } from "../engine/world.ts";
import { units } from "./dom.ts";
import { Flow } from "./flow.ts";
import type { Build } from "./share.ts";
import type { Sound } from "./sounds.ts";

/** The floor you can build on without a station map, in tiles. */
export const FLOOR = { left: -24, right: 23, bottom: -16, top: 15 };

export type Tool = "hand" | "container" | "plunger" | "screwdriver" | "rpld" | "machines";
/** What builds: the RPLD, or the menu with the machines that it doesn't make */
export type Device = "rpld" | "machines";

/** What the hand can hold. Canisters, packs and bottles only go in a ChemMaster here. */
export const CONTAINERS: VesselKind[] = vessels.filter((v) => v.units && !v.tags.includes("Bottle"));
export const TRANSFER_AMOUNTS = [5, 10, 15, 30, 60, 120];
/** In this many ticks every machine takes its turn exactly once. */
const ROUND = 61;
/** The game takes two seconds to deconstruct. Here the piece goes at once and the animation catches up. */
const DECONSTRUCT_SPEED = 8;
const PLUNGE_SECONDS = 1;
const UNCLOG_CHANCE = 0.75;

export interface Popup { x: number; y: number; text: string; since: number }
export interface Effect { sprite: string; x: number; y: number; since: number; until: number; speed: number }
interface Job { x: number; y: number; since: number; until: number; target: Entity; finish: () => void }
type SavedSolution = { contents: [string, number][]; temperature: number };
/** The parts of a saved piece that somebody filled by hand, and that it goes back to when it runs again */
interface Start { s?: Record<string, SavedSolution>; v?: object; di?: object; gr?: object }
const startOf = ({ s, v, di, gr }: any): Start | null => (s || v || di || gr ? { ...(s && { s }), ...(v && { v }), ...(di && { di }), ...(gr && { gr }) } : null);
const spot = ({ p, x, y }: { p: string; x: number; y: number }): string => `${p} ${x},${y}`;
/** One undo step: which pieces to take away and which to put back, or furniture that goes or comes back. */
interface Change { remove: { proto: string; x: number; y: number }[]; add: object[]; charges: number; furniture?: number }

/** Where the game says nothing, or only greys out a button */
const REFUSALS: Record<string, string> = {
  "not-all-grind": "Something in there can't be ground, only juiced.",
  "not-all-juice": "Something in there can't be juiced, only ground.",
  "reclaimer-off": "Its belt is off. Turn it on first.",
};

const EFFECT_TEXT: Record<string, string> = {
  Explosion: "Explosion! In the game this destroys what is around it.",
  AreaReactionEffect: "Smoke or foam spreads from here.",
  CreateGas: "Releases gas into the room.",
  Emp: "Electromagnetic pulse!",
  Flash: "Blinding flash!",
  SpawnEntity: "Something solid came out.",
  SpawnEntityFromTable: "Something came out.",
};

export class Game {
  world = new World(FLOOR);
  readonly flow = new Flow(this.world);
  readonly gun = new Rpld();
  readonly placer = new Placer();
  tool: Tool = "rpld";
  /** Whose pieces the bar shows */
  device: Device = "rpld";
  container = CONTAINERS.find((c) => c.id === "LargeBeaker")!;
  held: Held = { name: this.container.name, solution: solutionOf(this.container.units, true), transfer: fromInt(120) };
  dispenseAmount = 5;
  speed = 1;
  selected: Entity | null = null;
  popups: Popup[] = [];
  effects: Effect[] = [];
  jobs: Job[] = [];
  /** Real seconds since the page opened, for animations and timed actions */
  now = 0;
  /** Counts up whenever something other than the simulation changed */
  edits = 0;
  /** Hears what stirring or shaking did, and to what on the floor if it wasn't in the hand. */
  onMixed: (text: string, entity?: Entity) => void = () => {};
  /** The page plays these. */
  onSound: (sound: Sound) => void = () => {};
  private owed = 0;
  /** World time to pause at, when going one round at a time */
  private stopAt: number | null = null;
  /** What each piece held when the build was loaded, plus what was put in by hand */
  private readonly starts = new Map<string, Start>();
  private undoable: Change[] = [];
  private redoable: Change[] = [];

  get canUndo(): boolean { return this.undoable.length > 0; }
  get canRedo(): boolean { return this.redoable.length > 0; }

  /** Moves the clock. Building runs on real time, so it goes on while the world is paused. */
  advance(seconds: number): void {
    this.now += seconds;
    this.owed += seconds * this.speed * TICKS_PER_SECOND;
    for (let i = Math.min(Math.floor(this.owed), 40 * Math.max(1, this.speed)); i > 0; i--) {
      this.world.tick();
      if (this.stopAt === null || this.world.time < this.stopAt) continue;
      this.stopAt = null;
      this.speed = this.owed = 0;
      this.edits++;
      break;
    }
    this.owed %= 1;
    this.popups = this.popups.filter((p) => this.now - p.since < 3);
    this.effects = this.effects.filter((e) => this.now < e.until);
    for (const job of this.jobs.filter((j) => this.now >= j.until)) {
      this.jobs.splice(this.jobs.indexOf(job), 1);
      if (this.world.entities.has(job.target.id)) job.finish();
    }
    for (const { x, y, effect } of this.world.events.splice(0)) {
      const text = EFFECT_TEXT[effect["!type"]];
      if (text) this.say(x, y, text);
    }
  }

  say(x: number, y: number, text: string): void {
    this.popups = this.popups.filter((p) => p.x !== x || p.y !== y || p.text !== text);
    this.popups.push({ x, y, text, since: this.now });
  }

  // --- Building ---

  choose(recipe: Recipe): void {
    this.gun.recipe = recipe;
    this.tool = this.device = "rpld";
    this.edits++;
  }

  /** A machine from the other menu, or null to take them away. */
  chooseMachine(machine: Machine | null): void {
    this.placer.removing = machine === null;
    if (machine) this.placer.machine = machine;
    this.tool = this.device = "machines";
    this.edits++;
  }

  /** Puts a machine down, or takes one away with what is in it. */
  place(x: number, y: number, target: Entity | null): void {
    if (!this.world.hasFloor(x, y)) return this.say(x, y, loc("rcd-component-no-valid-grid"));
    if (this.placer.removing && !target && this.clearFurniture(x, y)) return;
    const outcome = this.placer.use(this.world, x, y, target);
    if (!outcome.ok) return this.say(x, y, outcome.message);
    this.onSound("build");
    if (target?.isVessel) {
      outcome.run();
      this.starts.delete(this.spotOf(target));
      return this.changed();
    }
    this.commit(() => void outcome.run());
  }

  build(x: number, y: number, layer: number, target: Entity | null): void {
    if (!this.world.hasFloor(x, y)) return this.say(x, y, loc("rcd-component-no-valid-grid"));
    if (this.jobs.some((j) => j.target === target)) return;
    if (this.gun.recipe.mode === "Deconstruct" && !target && this.clearFurniture(x, y)) return;
    const outcome = this.gun.use(this.world, x, y, layer, target);
    if (!outcome.ok) return this.say(x, y, outcome.message);
    this.onSound("build");
    const { recipe } = this.gun;
    if (recipe.mode === "Deconstruct") {
      this.commit(() => void outcome.run());
      this.effects.push({ sprite: "rcd/deconstruct2", x, y, since: this.now, until: this.now + outcome.delay / DECONSTRUCT_SPEED, speed: DECONSTRUCT_SPEED });
      return;
    }
    this.commit(() => void outcome.run());
    this.effects.push({ sprite: "rcd/construct0", x, y, since: this.now, until: this.now + 1.2, speed: 1 });
  }

  /** Takes away what the station has on a tile. The RPLD can't, but in a round nothing stops you from doing it by hand. */
  private clearFurniture(x: number, y: number): boolean {
    const found = this.world.site?.furnitureAt(x, y) ?? null;
    if (found === null) return false;
    this.world.site!.toggle(found);
    this.onSound("build");
    this.remember({ remove: [], add: [], charges: 0, furniture: found });
    return true;
  }

  /** Runs a change to the world and remembers how to take it back. */
  private commit(change: () => void): void {
    const before = new Map([...this.world.entities].map(([id, e]) => [id, e] as const));
    const charges = this.gun.charges;
    change();
    const gone = [...before.values()].filter((e) => !this.world.entities.has(e.id));
    const fresh = [...this.world.entities.values()].filter((e) => !before.has(e.id));
    this.remember({
      remove: fresh.map(({ proto, x, y }) => ({ proto, x, y })),
      add: gone.map((e) => e.save()),
      charges: charges - this.gun.charges,
    });
  }

  private remember(change: Change): void {
    this.undoable.push(change);
    if (this.undoable.length > 200) this.undoable.shift();
    this.redoable = [];
    this.changed();
  }

  private changed(): void {
    this.flow.forgetRoutes();
    if (this.selected && !this.world.entities.has(this.selected.id)) this.selected = null;
    this.edits++;
  }

  private revert(from: Change[], to: Change[]): void {
    const change = from.pop();
    if (!change) return;
    const removed: object[] = [];
    for (const { proto, x, y } of change.remove) {
      const found = this.world.allAt(x, y).filter((e) => e.proto === proto).at(-1);
      if (!found) continue;
      removed.push(found.save());
      this.world.remove(found);
    }
    const added = change.add.map((saved) => this.world.restore(saved));
    const { furniture } = change;
    if (furniture !== undefined) this.world.site?.toggle(furniture);
    this.gun.charges = Math.min(maxCharges, Math.max(0, this.gun.charges + change.charges));
    to.push({ remove: added.map(({ proto, x, y }) => ({ proto, x, y })), add: removed, charges: -change.charges, furniture });
    this.changed();
  }

  undo(): void { this.revert(this.undoable, this.redoable); }
  redo(): void { this.revert(this.redoable, this.undoable); }

  /** The R key. Ducts and sinks only turn while they are loose, and the smart dispenser never does. */
  rotate(entity: Entity, turns: number): void {
    if (entity.anchored && !entity.def.comps.Rotatable?.rotateWhileAnchored) {
      return this.say(entity.x, entity.y, `The ${entity.def.name} can't be turned while it is anchored.`);
    }
    this.world.rotate(entity, turns);
    this.flow.forgetRoutes();
    this.edits++;
  }

  /** The screwdriver: moves a duct to the next layer, or to the one asked for. */
  changeLayer(duct: Entity, layer?: number): void {
    const { x, y } = duct;
    if (!duct.hasLayer) return this.say(x, y, "The screwdriver only works on ducts that have a layer.");
    const before = duct.save();
    const next = layer ?? (duct.nodes[0].layer + 1) % LAYER_NAMES.length;
    const fits = this.world.setLayer(duct, next);
    this.onSound("screwdriver");
    this.remember({ remove: [{ proto: duct.proto, x, y }], add: [before], charges: 0 });
    this.say(x, y, loc("atmos-pipe-layers-component-change-layer", { layerName: LAYER_NAMES[next].toLowerCase() }));
    if (!fits) this.say(x, y, `The ${duct.def.name} doesn't fit over the other pipes!`);
  }

  // --- Containers and plunger ---

  hold(container: VesselKind): void {
    const solution = solutionOf(container.units, container.canReact);
    for (const { id, amount } of this.held.solution.contents) addReagent(solution, id, Math.min(amount, solution.available));
    this.take(new Vessel(container, solution));
  }

  /** Puts this container in the hand, in place of what was there. It pours no more at a time than its kind can. */
  private take({ kind, solution }: Vessel): void {
    this.container = kind;
    const amounts = TRANSFER_AMOUNTS.filter((n) => n >= kind.least && n <= kind.most);
    const wanted = (this.held.transfer ?? Infinity) / 100;
    this.held = { name: kind.name, solution, transfer: fromInt(amounts.filter((n) => n <= wanted).at(-1) ?? amounts[0]) };
    this.edits++;
  }

  /** What is in the hand, as a container of its own. The hand gets a new, empty one of the same kind. */
  private giveAway(): Vessel {
    const vessel = new Vessel(this.container, this.held.solution);
    this.take(new Vessel(this.container));
    return vessel;
  }

  /** Stands the container in hand on the floor. */
  putDown(x: number, y: number): void {
    if (!this.world.isOpen(x, y)) return;
    const { kind, solution } = this.giveAway();
    const placed = this.world.spawn(kind.id, x, y);
    placed.solution(kind.solution).addSolution(solution);
    this.mark(placed, true);
    this.say(x, y, `Put down the ${kind.name}.`);
  }

  /** Takes a container off the floor. What was in the hand takes its place, unless it was empty. */
  pickUp(entity: Entity): void {
    const { x, y, def, proto } = entity;
    const kind = vessels.find((v) => v.id === proto)!;
    const mine = this.held.solution.volume > 0 ? this.giveAway() : null;
    const solution = solutionOf(kind.units, kind.canReact);
    solution.addSolution(entity.solution(kind.solution));
    this.world.remove(entity);
    this.starts.delete(this.spotOf(entity));
    this.take(new Vessel(kind, solution));
    if (this.tool === "hand") this.tool = "container";
    if (mine) {
      const placed = this.world.spawn(mine.kind.id, x, y);
      placed.solution(mine.kind.solution).addSolution(mine.solution);
      this.mark(placed, true);
    }
    this.say(x, y, `Picked up the ${def.name}.`);
    this.changed();
  }

  /** Jug to jug: what is in the hand goes into the one on the floor. With nothing in the hand, it is the other way around. */
  private pourVessel(entity: Entity): void {
    const { x, y, def } = entity;
    const theirs = [...entity.solutions.values()][0];
    const { held } = this;
    const filling = held.solution.volume > 0;
    const [from, to] = filling ? [held.solution, theirs] : [theirs, held.solution];
    const before = from.clone();
    const amount = this.world.transfer(from, to, held.transfer, entity);
    if (amount > 0) {
      this.onSound("glug");
      if (filling) this.tellPoured(entity, before, from);
      this.say(x, y, loc("comp-solution-transfer-transfer-solution", { amount: units(amount), target: filling ? def.name : held.name }));
    } else this.say(x, y, from.volume <= 0 ? "Both are empty." : loc("comp-solution-transfer-is-full", { target: filling ? def.name : held.name }));
    this.mark(entity, true);
  }

  /** Stirs or shakes the container in hand, or one on the floor. */
  mix(way: "Stir" | "Shake", entity?: Entity): void {
    const solution = entity ? [...entity.solutions.values()][0] : this.held.solution;
    const name = entity?.def.name ?? this.held.name;
    const at = entity ?? this.selected ?? { x: 0, y: 0 };
    const before = JSON.stringify(solution.contents);
    this.world.mix(solution, way, at);
    const changed = before !== JSON.stringify(solution.contents);
    this.onMixed(`${way === "Stir" ? "You stir" : "You shake"} the ${name}${changed ? "." : ". Nothing happens."}`, entity);
    if (entity) this.mark(entity, true);
    this.edits++;
  }

  // --- Containers in machines ---

  /** Puts the container in hand into a machine. What was in there comes back to the hand. */
  insertHeld(entity: Entity, slot: string): void {
    const { kind } = new Vessel(this.container);
    const back = insert(entity, slot, new Vessel(kind, this.held.solution));
    if (back === undefined) return this.say(entity.x, entity.y, accepts(entity.slots.get(slot)!, kind) ? "Not while it is running." : `A ${kind.name} doesn't go in there.`);
    for (const { id, amount } of this.held.solution.contents) this.flow.poured(entity, id, amount);
    this.take(back ?? new Vessel(kind));
    this.onSound("click");
    this.mark(entity);
  }

  /** Puts in a new one of this kind, and keeps the hand as it is. */
  insertNew(entity: Entity, slot: string, kind: VesselKind): void {
    if (entity.slots.get(slot)!.vessel) return;
    insert(entity, slot, new Vessel(kind));
    this.mark(entity);
  }

  /** Takes the container out and into the hand. What the hand had goes in, if it has something and fits. */
  ejectHeld(entity: Entity, slot: string): void {
    if (!entity.slots.get(slot)?.vessel) return;
    if (this.held.solution.volume > 0 && accepts(entity.slots.get(slot)!, this.container)) return this.insertHeld(entity, slot);
    const vessel = eject(entity, slot);
    if (!vessel) return this.say(entity.x, entity.y, "Not while it is running.");
    if (this.held.solution.volume > 0) {
      const free = [[0, -1], [1, 0], [-1, 0], [0, 1]].map(([dx, dy]) => [entity.x + dx, entity.y + dy]).find(([x, y]) => this.world.isOpen(x, y) && !this.world.allAt(x, y).some((e) => e.isVessel || e.isMachine));
      if (free) this.putDown(free[0], free[1]);
    }
    this.take(vessel);
    this.mark(entity);
  }

  /** After something was done by hand: says why it didn't work, and remembers what the machine holds now. */
  worked(entity: Entity, refusal: Refusal, own = false): void {
    if (refusal) this.say(entity.x, entity.y, REFUSALS[refusal] ?? loc(refusal));
    this.mark(entity, own);
  }

  private spotOf({ proto, x, y }: Entity): string { return spot({ p: proto, x, y }); }

  /** Keeps what is in a piece now as what it starts with. `own`: also what is in its own tank, which pipes fill too. */
  private mark(entity: Entity, own = false): void {
    const key = this.spotOf(entity);
    const now = startOf(entity.save()) ?? {};
    const s = own ? now.s : this.starts.get(key)?.s;
    const start = startOf({ ...now, s });
    if (start) this.starts.set(key, start);
    else this.starts.delete(key);
    this.edits++;
  }

  private tellPoured(entity: Entity, before: Solution, after: Solution): void {
    for (const { id, amount } of before.contents) {
      const gone = amount - after.amountOf(id);
      if (gone > 0) this.flow.poured(entity, id, gone);
    }
  }

  fillHeld(id: string, amount: number): void {
    addReagent(this.held.solution, id, Math.min(fromInt(amount), this.held.solution.available));
    this.edits++;
  }

  /** Clicking a machine with a container. Returns false when this machine doesn't take one. */
  useContainer(entity: Entity): boolean {
    const { comps } = entity.def;
    const { x, y } = entity;
    if (entity.isVessel) this.pourVessel(entity);
    else if (entity.beaker) {
      if (!accepts(entity.beaker, this.container)) {
        this.say(x, y, `A ${this.held.name} doesn't go in there.`);
        return false;
      }
      this.insertHeld(entity, [...entity.slots].find(([, s]) => s === entity.beaker)![0]);
    } else if (comps.PlumbingInput) {
      if (this.held.solution.volume <= 0) return false;
      const before = this.held.solution.clone();
      const amount = this.world.pour(entity, this.held);
      if (amount > 0) {
        this.keepPoured(entity, before);
        this.onSound("glug");
      }
      this.say(x, y, amount > 0 ? loc("plumbing-input-poured", { amount: units(amount) }) : loc("plumbing-input-full"));
    } else if (entity.drawable()) {
      const from = entity.drawable()!;
      const amount = this.world.draw(entity, this.held);
      if (amount > 0) {
        this.say(x, y, loc("plumbing-output-filled", { amount: units(amount) }));
        this.onSound("glug");
      } else this.say(x, y, from.volume <= 0 ? loc("plumbing-output-empty") : loc("plumbing-smart-dispenser-jug-full"));
    } else return false;
    this.edits++;
    return true;
  }

  /** Keeps what was just poured in, for the flow and for running it again from the start. */
  private keepPoured(entity: Entity, before: Solution): void {
    const key = spot({ p: entity.proto, x: entity.x, y: entity.y });
    const start = this.starts.get(key)?.s ?? {};
    const input = start.input ?? { contents: [], temperature: before.temperature };
    const poured = new Map(input.contents);
    for (const { id, amount } of before.contents) {
      const gone = amount - this.held.solution.amountOf(id);
      if (gone <= 0) continue;
      poured.set(id, (poured.get(id) ?? 0) + gone);
      this.flow.poured(entity, id, gone);
    }
    this.starts.set(key, { s: { ...start, input: { ...input, contents: [...poured] } } });
  }

  dump(entity: Entity): void {
    const amount = this.world.dump(entity, this.held);
    this.say(entity.x, entity.y, amount > 0 ? `Emptied ${units(amount)}u into the ${entity.def.name}.` : `The ${entity.def.name} is full!`);
    this.edits++;
  }

  usePlunger(entity: Entity): void {
    const { x, y, def } = entity;
    if (this.jobs.some((j) => j.target === entity)) return;
    if (def.comps.Drain) {
      const held = entity.solution("drainBuffer");
      if (held.available > 0) return this.say(x, y, `The ${def.name} isn't clogged.`);
      this.jobs.push({
        x, y, since: this.now, until: this.now + PLUNGE_SECONDS, target: entity,
        finish: () => {
          const works = Math.random() < UNCLOG_CHANCE;
          if (works) held.clear();
          this.say(x, y, works ? `The ${def.name} unclogs.` : `The ${def.name} is still full.`);
        },
      });
    } else if (def.comps.Plungeable) {
      const amount = this.world.plunge(entity);
      if (amount > 0) this.onSound("glug");
      this.say(x, y, amount > 0 ? loc("plumbing-drain-success", { amount: units(amount) }) : loc("plumbing-drain-empty"));
    } else this.say(x, y, "The plunger does nothing here.");
    this.edits++;
  }

  // --- Whole builds ---

  load(saved: object[], site: Site | null = null): void {
    this.starts.clear();
    for (const piece of saved as any[]) {
      const start = startOf(piece);
      if (start) this.starts.set(spot(piece), start);
    }
    this.undoable = [];
    this.redoable = [];
    this.replace(saved, site);
  }

  /** The build as it is kept and shared: with what it started with, or else `running`, with what the machines hold now. */
  save(running = false): Build {
    const { site } = this.world;
    return { pieces: running ? this.world.save() : this.snapshot(), ...(site && { map: site.map.id, cleared: [...site.cleared] }) };
  }

  /** The build with its starting contents (what was poured in by hand, not mid-run leftovers). */
  snapshot(): object[] {
    return this.world.save().map((piece: any) => {
      const start = this.starts.get(spot(piece));
      const { s: _s, v: _v, di: _di, gr: _gr, ...rest } = piece;
      return { ...rest, ...start };
    });
  }

  /** Runs the same build again: machines go back to what they started with. */
  restart(): void {
    const { selected } = this;
    this.replace(this.snapshot(), this.world.site);
    this.selected = (selected && this.world.allAt(selected.x, selected.y).find((e) => e.proto === selected.proto)) ?? null;
  }

  private replace(saved: object[], site: Site | null): void {
    const { powered } = this.world;
    this.world = new World(site?.area ?? FLOOR, Math.random, site);
    this.world.load(saved.filter((s: any) => entities[s.p] && Number.isInteger(s.x) && Number.isInteger(s.y) && this.world.hasFloor(s.x, s.y)));
    this.world.setPowered(powered);
    this.flow.watch(this.world);
    this.jobs = [];
    this.selected = null;
    this.stopAt = null;
    this.edits++;
  }

  /** Lets every machine take one turn, then pauses. */
  step(): void {
    this.stopAt = this.world.time + ROUND * TICK;
    this.speed = 1;
    this.edits++;
  }

  setSpeed(speed: number): void {
    this.speed = speed;
    this.stopAt = null;
    this.edits++;
  }

  /** Seconds the world has been running, smoother than its ticks. */
  get clock(): number { return this.world.time / SECOND + (this.speed ? this.owed / TICKS_PER_SECOND : 0); }
}

export const recipeOf = (id: string): Recipe | undefined => recipes.find((r) => r.id === id);
export const DECONSTRUCT = recipes.find((r) => r.mode === "Deconstruct")!;

/** The game calls every shape "fluid duct"; the shape is added here to tell them apart. */
export function labelOf(recipe: Recipe): string {
  if (recipe.mode === "Deconstruct") return loc("rcd-component-deconstruct");
  const shape = /^PlumbingDuct(Straight|Bend|TJunction|Fourway)$/.exec(recipe.prototype)?.[1];
  const { name } = entities[recipe.prototype];
  return shape ? `${name} (${shape === "TJunction" ? "T" : shape.toLowerCase()})` : name;
}
