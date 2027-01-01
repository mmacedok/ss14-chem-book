import raw from "../data/game.json" with { type: "json" };
import { fromDouble, type Cents } from "./fixed.ts";

export interface Reagent {
  name: string;
  desc: string;
  color: string;
  heat: number;
  group: string;
  /** Evaporation speed, if it dries at all */
  dries?: number;
  settles?: "always" | "joins";
}

export interface Effect { "!type": string; [field: string]: unknown }

export interface Reaction {
  id: string;
  reactants: { id: string; amount: Cents; catalyst: boolean }[];
  products: { id: string; amount: Cents }[];
  minTemp: number;
  maxTemp: number;
  priority: number;
  quantized: boolean;
  conserveEnergy: boolean;
  mixer: string[] | null;
  effects: Effect[];
}

export interface EntityProto {
  name: string;
  desc: string;
  nodes: { name: string; dir: string; layer: string | number }[];
  solutions: { id: string; maxVol: number; canReact: boolean }[];
  comps: Record<string, Record<string, any> | undefined>;
}

export interface Recipe {
  id: string;
  category: string;
  sprite: string;
  mode: "ConstructObject" | "Deconstruct";
  prototype: string;
  mirrorPrototype?: string;
  cost?: number;
  hasLayers?: boolean;
}

/** A machine that the RPLD doesn't make. `ring` is where the machine menu has it. */
export interface Machine { id: string; ring: string }

/** What a container is like: a beaker, a jug, or the boxes a ChemMaster fills. */
export interface VesselKind {
  id: string;
  name: string;
  tags: string[];
  sprite: string;
  empty: string;
  /** Liquid it takes, in units. Canisters and packs have none. */
  units: number;
  canReact: boolean;
  /** The name of its solution in the game. Pipes only draw from the ones called "beaker". */
  solution: string;
  /** Does it go in a dispenser, a ChemMaster or on a hotplate? */
  fits: boolean;
  /** The most and least it pours at a time */
  most: number;
  least: number;
  shakes: boolean;
  /** Pictures of how full it is, or 0 */
  levels: number;
  fill: string;
  /** Pills or patches that fit in it */
  holds: number;
}

/** Something for a grinder, and what one piece of it gives. */
export interface Grindable { id: string; name: string; grind: [string, number][]; juice: [string, number][]; stack: boolean }

export const source = raw.source;
export const gases = raw.gases as Record<string, { reagent: string; heat: number }>;
export const reagents = raw.reagents as Record<string, Reagent>;
export const vessels = (raw.vessels as Partial<VesselKind>[]).map((v) => ({
  units: 0, canReact: true, solution: "", fits: false, most: 0, least: 0, shakes: false, levels: 0, fill: "", holds: 0, ...v,
})) as VesselKind[];
export const vesselKinds = new Map(vessels.map((v) => [v.id, v]));
export const grindables = new Map((raw.grindable as unknown as Grindable[]).map((g) => [g.id, g]));
export const machines = raw.machines as Machine[];
/** Machines, ducts, and the containers that can stand on the floor. */
export const entities: Record<string, EntityProto> = {
  ...raw.entities as unknown as Record<string, EntityProto>,
  ...Object.fromEntries(vessels.filter((v) => v.units).map((v): [string, EntityProto] => [v.id, {
    name: v.name, desc: "", nodes: [], solutions: [{ id: v.solution, maxVol: v.units, canReact: v.canReact }],
    comps: { Vessel: {}, Sprite: { drawdepth: "Items" } },
  }])),
};
/** What the RPLD makes. */
export const recipes = raw.rpld.recipes as Recipe[];
export const maxCharges = raw.rpld.charges;
const text = raw.rpld.text as Record<string, string>;

/** ReactionPrototype.CompareTo: priority, then fewer products, then id. */
export function compareReactions(a: Reaction, b: Reaction): number {
  return b.priority - a.priority || a.products.length - b.products.length || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

export const reactions: Reaction[] = (raw.reactions as any[])
  .map((r) => ({
    ...r,
    reactants: r.reactants.map(([id, amount, catalyst]: [string, number, boolean]) => ({ id, amount: fromDouble(amount), catalyst })),
    products: r.products.map(([id, amount]: [string, number]) => ({ id, amount: fromDouble(amount) })),
    minTemp: Math.fround(r.minTemp),
    maxTemp: r.maxTemp === null ? Infinity : Math.fround(r.maxTemp),
  }))
  .sort(compareReactions);

/** A line of the game's own text, with its {$variables} filled in. */
export function loc(key: string, vars: Record<string, string | number> = {}): string {
  const line = text[key];
  if (line === undefined) return key;
  return line
    .replace(/\{\s*CAPITALIZE\(THE\(\$(\w+)\)\)\s*\}/g, (_, name) => `The ${vars[name]}`)
    .replace(/\{\s*THE\(\$(\w+)\)\s*\}/g, (_, name) => `the ${vars[name]}`)
    .replace(/\{\s*MAKEPLURAL\(\$(\w+)\)\s*\}/g, (_, name) => `${vars[name]}s`)
    .replace(/\{\s*\$(\w+)\s*\}/g, (_, name) => String(vars[name] ?? ""));
}
