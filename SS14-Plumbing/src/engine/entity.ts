import { entities, gases, grindables, reagents, type EntityProto } from "./data.ts";
import { fromDouble, type Cents } from "./fixed.ts";
import { parseDir, parseLayer, PlumbingNode, type NodeOwner } from "./nodes.ts";
import { ROOM_TEMPERATURE, Solution, solutionOf } from "./solution.ts";
import { SlotMap } from "./slotmap.ts";
import { accepts, Vessel, type Slot } from "./vessels.ts";

const DEFAULT_TRANSFER = 20;

export interface Inlet { solution: string; names: string[]; transfer: Cents; roundRobin: Map<string, number> }
/** `slot`: the outlet gives from the container in that slot, and only while its valve is open */
export interface Outlet { solution: string; names: string[]; connected: boolean; slot: string | null; enabled: boolean }
export interface Filter { enabled: boolean; reagents: Set<string> }
export interface InlineFilter extends Filter { roundRobin: number }
export interface Reactor { enabled: boolean; targets: SlotMap<Cents>; temperature: number }
export interface Battery { charge: number; max: number; rate: number; updated: number }
export interface Synthesizer {
  enabled: boolean;
  selected: string | null;
  costs: Record<string, number>;
  battery: Battery;
}
/** `jugs` are the bottles inside it, and `costs` what it makes from its power cell instead */
export interface Dispenser {
  amount: number;
  jugs: { id: string; left: Cents; full: Cents }[];
  costs: Record<string, number>;
  battery: Battery;
}
/** `internal`: pills and bottles are filled from its buffer, not from the beaker */
export interface ChemMaster { discard: boolean; internal: boolean; amount: number; pillType: number; label: string; dosage: number; limit: { pill: number; patch: number } }
/** `end`: when what it is doing now is finished, in world time */
export interface Grinder { items: { id: string; count: number }[]; program: "grind" | "juice" | null; end: number }
export interface Mixer { ways: string[]; seconds: number; end: number | null }
/** `gas`: what is in the atmos pipe behind it, chosen by the player because the sandbox has no atmos */
export interface Condenser { enabled: boolean; gas: string | null }
export interface PillPress {
  enabled: boolean;
  dosage: number;
  patches: boolean;
  pillType: number;
  label: string;
  mixing: boolean;
  east: number;
  west: number;
  made: Pill[];
}
export interface Pill { patch: boolean; type: number; label: string; contents: Solution }
export interface Drain { auto: boolean; destroyed: number; next: number }

/** What an outlet gives out while there is no container in its slot */
const NOTHING = new Solution();
/** A reagent grinder takes this many things at a time. */
export const GRINDER_ROOM = 6;
/** The power cell that dispensers come with, and the synthesizer's battery */
const CELL = 720;
const clampInt = (value: unknown, least: number, most: number): number => Math.min(Math.max(Math.trunc(Number(value)) || 0, least), most);

/** A placed duct or machine, with only the parts its prototype gives it. */
export class Entity implements NodeOwner {
  readonly id: number;
  /** Only a duct's changes, when it is moved to another layer */
  proto: string;
  def: EntityProto;
  readonly x: number;
  readonly y: number;
  /** Quarter turns, counterclockwise. Always 0 for the smart dispenser, which has a fixed rotation. */
  turns: number;
  /** A duct that ended up overlapping another one lies loose on the floor, connected to nothing. */
  anchored = true;
  readonly nodes: PlumbingNode[];
  readonly isDuct: boolean;
  readonly bridgedOutlets: Set<string> | null = null;
  readonly manifold: { a: Set<string>; b: Set<string> } | null = null;
  readonly solutions = new Map<string, Solution>();

  /** Drives the working animation, bugs included: some machines forget to turn it off. */
  running = false;
  interval: number | null;
  nextUpdate = 0;
  inlet?: Inlet;
  outlet?: Outlet;
  filter?: Filter;
  inline?: InlineFilter;
  reactor?: Reactor;
  synth?: Synthesizer;
  press?: PillPress;
  condenser?: Condenser;
  drain?: Drain;
  dispenser?: Dispenser;
  master?: ChemMaster;
  grinder?: Grinder;
  /** The industrial grinder: is its belt running? */
  reclaimer?: { enabled: boolean };
  mixer?: Mixer;
  /** What a hotplate gives to the container on it, in watts */
  heater?: number;
  /** Containers inside or on top of it */
  readonly slots = new Map<string, Slot>();
  /** Smart dispenser: most it takes of each reagent */
  maxPerReagent?: Cents;

  constructor(id: number, proto: string, x: number, y: number, turns: number) {
    this.id = id;
    this.proto = proto;
    this.x = x;
    this.y = y;
    const def = entities[proto];
    if (!def) throw new Error(`Unknown entity ${proto}`);
    this.def = def;
    this.turns = def.comps.Transform?.noRot ? 0 : turns;
    const c = def.comps;
    this.isDuct = c.Tag?.tags?.includes("PlumbingDuct") ?? false;
    const layer = c.AtmosPipeLayers && !c.PlumbingManifold ? c.AtmosPipeLayers.pipeLayer ?? "Primary" : null;
    this.nodes = def.nodes.map((n) => new PlumbingNode(this, n.name, parseDir(n.dir), parseLayer(layer ?? n.layer), this.turns));
    for (const s of def.solutions) this.solutions.set(s.id, solutionOf(s.maxVol, s.canReact));
    if (c.PlumbingManifold) this.manifold = { a: new Set(c.PlumbingManifold.sideA), b: new Set(c.PlumbingManifold.sideB) };
    this.interval = c.PlumbingDevice ? c.PlumbingDevice.updateInterval ?? 2 : null;
    if (c.PlumbingInlet) {
      this.inlet = {
        solution: c.PlumbingInlet.solutionName ?? "tank",
        names: c.PlumbingInlet.inletNames ?? ["inlet"],
        transfer: fromDouble(c.PlumbingInlet.transferAmount ?? DEFAULT_TRANSFER),
        roundRobin: new Map(),
      };
    }
    if (c.PlumbingOutlet) {
      const connected = c.PlumbingOutlet.connectedOutlets ?? false;
      this.outlet = {
        solution: c.PlumbingOutlet.solutionName ?? "tank",
        names: c.PlumbingOutlet.outletNames ?? ["outlet"],
        connected,
        slot: c.PlumbingOutlet.containerSlotId ?? null,
        enabled: c.PlumbingOutlet.enabled ?? true,
      };
      if (connected) this.bridgedOutlets = new Set(this.outlet.names);
    }
    if (c.PlumbingFilter) this.filter = { enabled: true, reagents: new Set() };
    if (c.PlumbingInlineFilter) this.inline = { enabled: true, reagents: new Set(), roundRobin: 0 };
    if (c.PlumbingReactor) this.reactor = { enabled: true, targets: new SlotMap(), temperature: ROOM_TEMPERATURE };
    if (c.PlumbingSynthesizer) {
      this.synth = {
        enabled: true,
        selected: null,
        costs: c.PlumbingSynthesizer.generatableReagents,
        battery: { charge: CELL, max: CELL, rate: c.Charger!.chargeRate, updated: 0 },
      };
    }
    for (const [name, takes] of Object.entries(c.Slots ?? {})) this.slots.set(name, { takes, vessel: null });
    if (c.ReagentDispenser) {
      this.dispenser = {
        amount: 10,
        jugs: c.ReagentDispenser.jugs.map(([id, units]: [string, number]) => ({ id, left: fromDouble(units), full: fromDouble(units) })),
        costs: c.ReagentDispenser.generatableReagents ?? {},
        battery: { charge: CELL, max: CELL, rate: c.Charger!.chargeRate, updated: 0 },
      };
    }
    if (c.ChemMaster) {
      const limit = { pill: c.ChemMaster.pillDosageLimit, patch: c.ChemMaster.patchDosageLimit };
      this.master = { discard: false, internal: false, amount: 10, pillType: 0, label: "", dosage: Math.min(limit.pill, 20), limit };
    }
    if (c.ReagentGrinder) this.grinder = { items: [], program: null, end: 0 };
    if (c.MaterialReclaimer) this.reclaimer = { enabled: c.MaterialReclaimer.enabled ?? true };
    if (c.SolutionContainerMixer) this.mixer = { ways: c.ReactionMixer!.reactionTypes, seconds: c.SolutionContainerMixer.mixDuration, end: null };
    if (c.SolutionHeater) this.heater = c.SolutionHeater.heatPerSecond;
    if (c.PlumbingPillPress) {
      this.press = {
        enabled: true, dosage: 10, patches: false, pillType: 0, label: "", mixing: false, east: 0, west: 0, made: [],
      };
    }
    if (c.GasCondenser) {
      this.condenser = { enabled: true, gas: null };
      this.interval = 1;
    }
    if (c.Drain) {
      this.drain = { auto: c.Drain.autoDrain ?? true, destroyed: c.Drain.unitsDestroyedPerSecond ?? 3, next: 0 };
    }
    if (c.PlumbingSmartDispenser) this.maxPerReagent = fromDouble(c.PlumbingSmartDispenser.maxPerReagent);
  }

  /** A plain duct can move between layers. A manifold is on all of them. */
  get hasLayer(): boolean {
    return this.isDuct && !this.manifold;
  }

  /** A beaker or jug standing on the floor */
  get isVessel(): boolean {
    return this.def.comps.Vessel !== undefined;
  }

  get isMachine(): boolean {
    return !this.isDuct && !this.isVessel;
  }

  /** The container it works with: in its beaker slot, in its mixer or on its plate. */
  get beaker(): Slot | null {
    return this.slots.get("beakerSlot") ?? this.slots.get("mixer") ?? this.slots.get("placed") ?? null;
  }

  /** Everything that holds liquid here: its own solutions and the containers in it. */
  get holding(): [name: string, solution: Solution][] {
    const inside = [...this.slots.values()].flatMap(({ vessel }): [string, Solution][] => (vessel?.kind.units ? [[vessel.kind.name, vessel.solution]] : []));
    return [...this.solutions, ...inside];
  }

  solution(name: string): Solution {
    const solution = this.solutions.get(name);
    if (!solution) throw new Error(`${this.proto} has no solution ${name}`);
    return solution;
  }

  /** What a container can be filled from: an output, a sink or a condenser's tank. */
  drawable(): Solution | null {
    const { PlumbingOutput: output, DrainableSolution: drain } = this.def.comps;
    if (output) return this.solution(output.solutionName ?? "output");
    return drain ? this.solution(drain.solution) : null;
  }

  /** The solution an outlet gives out: a filter has one lane per outlet. */
  outletSolution(node: string): Solution {
    if (this.filter) return this.solution(node === "outletFilter" ? "bufferFiltered" : "buffer");
    const { slot, solution } = this.outlet!;
    if (!slot) return this.solution(solution);
    const vessel = this.slots.get(slot)?.vessel;
    // The game looks for a solution called "beaker" in there. A vial's is called "drink", so pipes find nothing.
    return vessel && vessel.kind.solution === solution ? vessel.solution : NOTHING;
  }

  /** PlumbingPullAttemptEvent: does this machine let the reagent out through that outlet? */
  allowsPull(node: string, reagent: string): boolean {
    if (this.synth) return this.synth.selected === reagent;
    if (this.filter) {
      if (!this.filter.enabled) return node !== "outletFilter";
      return (node === "outletFilter") === this.filter.reagents.has(reagent);
    }
    return true;
  }

  /** PlumbingPullIntoAttemptEvent: how much of the reagent this machine still takes. */
  roomFor(reagent: string, amount: Cents): Cents {
    if (this.maxPerReagent === undefined) return amount;
    return Math.max(0, Math.min(amount, this.maxPerReagent - this.solution("fridge").amountOf(reagent)));
  }

  /** The settings and contents worth keeping in a saved or shared build. */
  save(): Record<string, unknown> {
    const out: Record<string, unknown> = { p: this.proto, x: this.x, y: this.y, r: this.turns };
    if (!this.anchored) out.loose = 1;
    const filled = [...this.solutions].filter(([, s]) => s.volume > 0);
    if (filled.length) out.s = Object.fromEntries(filled.map(([name, s]) => [name, s.toJSON()]));
    const f = this.filter ?? this.inline;
    if (f) out.f = { on: f.enabled, ids: [...f.reagents] };
    if (this.reactor) out.re = { on: this.reactor.enabled, t: this.reactor.temperature, ids: [...this.reactor.targets] };
    if (this.synth) out.sy = { on: this.synth.enabled, id: this.synth.selected };
    if (this.condenser) out.gc = { on: this.condenser.enabled, gas: this.condenser.gas };
    if (this.press) {
      const { made: _made, ...settings } = this.press;
      out.pr = settings;
    }
    const inside = [...this.slots].filter(([, { vessel }]) => vessel);
    if (inside.length) out.v = Object.fromEntries(inside.map(([name, { vessel }]) => [name, vessel!.save()]));
    if (this.outlet?.slot && this.outlet.enabled) out.ov = 1;
    if (this.dispenser) {
      const { amount, jugs } = this.dispenser;
      const used = jugs.some((j) => j.left !== j.full);
      if (used || amount !== 10) out.di = { a: amount, ...(used && { j: jugs.map((j) => j.left) }) };
    }
    if (this.master) {
      const { limit: _limit, ...settings } = this.master;
      out.cm = settings;
    }
    if (this.grinder?.items.length) out.gr = this.grinder.items;
    if (this.reclaimer?.enabled) out.mr = 1;
    return out;
  }

  restore(saved: any): void {
    this.anchored = !saved.loose;
    for (const [name, s] of Object.entries(saved.s ?? {})) this.solutions.get(name)?.load(s as any);
    const f = this.filter ?? this.inline;
    if (f && saved.f) {
      f.enabled = !!saved.f.on;
      f.reagents = new Set((saved.f.ids as string[]).filter((id) => reagents[id]).slice(0, 10));
    }
    if (this.reactor && saved.re) {
      this.reactor.enabled = !!saved.re.on;
      this.reactor.temperature = Math.fround(saved.re.t);
      for (const [id, amount] of saved.re.ids) if (reagents[id]) this.reactor.targets.set(id, amount);
    }
    if (this.synth && saved.sy) {
      this.synth.enabled = !!saved.sy.on;
      if (saved.sy.id in this.synth.costs) this.synth.selected = saved.sy.id;
    }
    if (this.condenser && saved.gc) {
      this.condenser.enabled = !!saved.gc.on;
      if (Object.hasOwn(gases, saved.gc.gas)) this.condenser.gas = saved.gc.gas;
    }
    if (this.press && saved.pr) Object.assign(this.press, saved.pr, { made: [] });
    for (const [name, slot] of this.slots) {
      const vessel = Vessel.restore(saved.v?.[name]);
      if (vessel && accepts(slot, vessel.kind)) slot.vessel = vessel;
    }
    if (this.outlet?.slot) this.outlet.enabled = !!saved.ov;
    if (this.dispenser && saved.di) {
      this.dispenser.amount = clampInt(saved.di.a, 1, 120);
      this.dispenser.jugs.forEach((jug, i) => { if (saved.di.j) jug.left = clampInt(saved.di.j[i], 0, jug.full); });
    }
    if (this.master && saved.cm) {
      const { discard, internal, amount, pillType, label, dosage } = saved.cm;
      const { limit } = this.master;
      Object.assign(this.master, {
        discard: !!discard, internal: !!internal, amount: clampInt(amount, 1, 100000), pillType: clampInt(pillType, 0, 19),
        label: String(label ?? "").slice(0, 50), dosage: clampInt(dosage, 1, Math.max(limit.pill, limit.patch, 30)),
      });
    }
    if (this.grinder && Array.isArray(saved.gr)) {
      this.grinder.items = saved.gr.filter((i: any) => grindables.has(i?.id)).slice(0, GRINDER_ROOM)
        .map((i: any) => ({ id: i.id, count: grindables.get(i.id)!.stack ? clampInt(i.count, 1, 30) : 1 }));
    }
    if (this.reclaimer) this.reclaimer.enabled = !!saved.mr;
  }
}
