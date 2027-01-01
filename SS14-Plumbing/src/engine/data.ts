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

export const source = raw.source;
export const gases = raw.gases as Record<string, { reagent: string; heat: number }>;
export const reagents = raw.reagents as Record<string, Reagent>;
export const entities = raw.entities as unknown as Record<string, EntityProto>;
/** Not an RPLD recipe: in the game the condenser is a machine you assemble. Here it is placed like the rest, at no charge. */
const CONDENSER: Recipe = {
  id: "Condenser", category: "PlumbingSupply", sprite: "condenser", mode: "ConstructObject", prototype: "BaseGasCondenser", cost: 0,
};
export const recipes = [...raw.rpld.recipes as Recipe[], CONDENSER];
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
    .replace(/\{\s*MAKEPLURAL\(\$(\w+)\)\s*\}/g, (_, name) => `${vars[name]}s`)
    .replace(/\{\s*\$(\w+)\s*\}/g, (_, name) => String(vars[name] ?? ""));
}
