import { entities, gases, reagents, type EntityProto } from "./data.ts";
import { fromDouble, type Cents } from "./fixed.ts";
import { parseDir, parseLayer, PlumbingNode, type NodeOwner } from "./nodes.ts";
import { ROOM_TEMPERATURE, solutionOf, type Solution } from "./solution.ts";
import { SlotMap } from "./slotmap.ts";

const DEFAULT_TRANSFER = 20;

export interface Inlet { solution: string; names: string[]; transfer: Cents; roundRobin: Map<string, number> }
export interface Outlet { solution: string; names: string[]; connected: boolean }
export interface Filter { enabled: boolean; reagents: Set<string> }
export interface InlineFilter extends Filter { roundRobin: number }
export interface Reactor { enabled: boolean; targets: SlotMap<Cents>; temperature: number }
export interface Synthesizer {
  enabled: boolean;
  selected: string | null;
  costs: Record<string, number>;
  battery: { charge: number; max: number; rate: number; updated: number };
}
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
        battery: { charge: 720, max: 720, rate: c.Charger!.chargeRate, updated: 0 },
      };
    }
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

  get isMachine(): boolean {
    return !this.isDuct;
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
    return this.solution(this.outlet!.solution);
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
  }
}
