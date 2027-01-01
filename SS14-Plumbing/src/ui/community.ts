/**
 * Builds from "Big Fred's complete guide to plumbing", by Waiter, on the Starlight Discord. Placed tile by tile from the pictures there.
 * The order counts: each side of a machine joins the oldest piece on the next tile, so a duct under a machine comes before it.
 */
import { fromInt } from "../engine/fixed.ts";

const ROOM = 293.15;
const duct = (shape: string, x: number, y: number, r = 0) => ({ p: `PlumbingDuct${shape}`, x, y, r });
const machine = (kind: string, x: number, y: number, r = 0, more: object = {}) => ({ p: `Plumbing${kind}`, x, y, r, ...more });
const synth = (id: string, x: number, y: number, r = 0) => machine("Synthesizer", x, y, r, { sy: { on: true, id } });
/** A row side by side, facing the reactors above it or below it. */
const synths = (y: number, r: number, ...ids: string[]) => ids.map((id, x) => synth(id, x, y, r));
const holding = (solution: string, contents: Record<string, number>) =>
  ({ s: { [solution]: { contents: Object.entries(contents).map(([id, u]) => [id, fromInt(u)]), temperature: ROOM } } });
const only = (...ids: string[]) => ({ f: { on: true, ids } });

/** The guide's recipes: what the reactor asks for, in units, and its temperature. */
export const RECIPES = {
  Bicaridine: [{ Carbon: 60, Oxygen: 15, Sugar: 15 }],
  Dermaline: [{ Silicon: 15, Carbon: 15, Oxygen: 30, Phosphorus: 30 }],
  Leporazine: [{ Plasma: 1, Iron: 20, Silicon: 20, Copper: 40 }, 310],
  Inaprovaline: [{ Carbon: 30, Oxygen: 30, Sugar: 30 }],
  Insuzine: [{ Leporazine: 30, Silicon: 45, Carbon: 15 }, 433],
  Pyrazine: [{ Leporazine: 30, Dermaline: 30, Carbon: 30 }, 540],
  Lacerinol: [{ Bicaridine: 30, Carbon: 30, Hydrogen: 30 }, 335],
  Puncturase: [{ Bicaridine: 50, Oxygen: 25, Hydrogen: 25 }, 325],
  DexalinPlus: [{ Plasma: 1, Oxygen: 20, Carbon: 30, Iron: 30 }],
  Amoxla: [{ Nitrogen: 5, Hydrogen: 15, Carbon: 20, Iron: 20 }, 570],
  Dexalin: [{ Plasma: 1, Oxygen: 60 }],
  Cryoxadone: [{ Water: 30, Oxygen: 30, Dexalin: 30 }],
} satisfies Record<string, [Record<string, number>, number?]>;
export type Medicine = keyof typeof RECIPES;

export const making = (id: Medicine): object => {
  const [targets, kelvin = ROOM]: [Record<string, number>, number?] = RECIPES[id] as [Record<string, number>, number?];
  return { re: { on: true, t: kelvin, ids: Object.entries(targets).map(([what, u]) => [what, fromInt(u)]) } };
};
const reactor = (id: Medicine, x: number, y: number, r: number) => machine("Reactor", x, y, r, making(id));

export const BIC_DERM = [
  synth("Carbon", 0, 2), synth("Oxygen", 0, 1, 1), synth("Silicon", 1, 1), synth("Sugar", 0, 0, 2), synth("Phosphorus", 1, 0, 2),
  reactor("Bicaridine", 2, 1, 1), reactor("Dermaline", 2, 0, 1),
  duct("Bend", 3, 1), duct("TJunction", 3, 0, 2), machine("SmartDispenser", 4, 0),
];

export const BRUTES = [
  ...synths(0, 2, "Hydrogen", "Sugar", "Oxygen", "Carbon"),
  machine("SmartDispenser", 0, 3), duct("TJunction", 1, 3), duct("TJunction", 2, 3), duct("Bend", 3, 3),
  reactor("Bicaridine", 3, 1, 2), machine("Buffer", 3, 2, 2),
  duct("BendAlt2", 2, 2, 1), duct("Manifold", 2, 1), reactor("Puncturase", 2, 2, 2),
  duct("Straight", 1, 2), reactor("Lacerinol", 1, 1, 2),
];

export const BURNS = [
  ...synths(0, 2, "Oxygen", "Silicon", "Phosphorus", "Copper"), synth("Carbon", 0, 1, 1), synth("Iron", 2, 1, 1),
  machine("Input", 3, 1, 0, holding("input", { Plasma: 10 })),
  reactor("Dermaline", 0, 2, 2), machine("Buffer", 0, 3, 2), reactor("Leporazine", 2, 2, 2), machine("Buffer", 2, 3, 2),
  duct("Manifold", 1, 1), duct("StraightAlt1", 1, 2), duct("StraightAlt2", 1, 2), duct("Straight", 1, 3), duct("TJunctionAlt2", 1, 3),
  duct("Bend", 0, 4, 1), duct("BendAlt2", 1, 4, 1), duct("TJunction", 1, 4), duct("TJunction", 2, 4), duct("StraightAlt2", 2, 4, 1),
  duct("Manifold", 3, 4, 1), machine("SmartDispenser", 4, 4),
  reactor("Pyrazine", 1, 2, 2), reactor("Insuzine", 1, 3, 2),
];

export const FULL = [
  ...synths(0, 2, "Carbon", "Oxygen", "Sugar", "Silicon", "Phosphorus", "Hydrogen", "Copper", "Iron"),
  machine("Input", 8, 0, 0, holding("input", { Plasma: 10 })),
  duct("StraightAlt2", 1, 2, 1), duct("StraightAlt2", 2, 2, 1), duct("BendAlt2", 3, 2),
  ...(["Bicaridine", "Dermaline", "Leporazine"] as const).flatMap((id, x) => [reactor(id, x, 1, 2), machine("Buffer", x, 2, 2)]),
  duct("Manifold", 3, 1), reactor("Inaprovaline", 3, 2, 2),
  ...(["Insuzine", "Pyrazine", "Lacerinol", "Puncturase", "DexalinPlus"] as const).map((id, i) => reactor(id, 4 + i, 1, 2)),
  duct("Bend", 0, 3, 1), duct("TJunction", 1, 3), duct("TJunction", 2, 3), duct("TJunction", 3, 3), duct("TJunction", 4, 3, 3), machine("SmartDispenser", 4, 4),
  duct("TJunction", 4, 2, 1), duct("TJunction", 5, 2), duct("TJunction", 6, 2), duct("TJunction", 7, 2), duct("Bend", 8, 2),
];

const COMPACT_TOP = ["Bicaridine", "Puncturase", "Lacerinol", "Leporazine"] as const;
const COMPACT_LOW = ["Dermaline", "Pyrazine", "Insuzine", "DexalinPlus"] as const;
export const COMPACT = [
  ...synths(3, 0, "Carbon", "Oxygen", "Sugar", "Hydrogen"), ...synths(0, 2, "Phosphorus", "Silicon", "Copper", "Iron"),
  duct("BendAlt1", 4, 3), duct("TJunctionAlt1", 4, 2, 3), duct("Bend", 4, 0, 3), duct("Bend", 5, 1, 3),
  machine("Input", 4, 1, 0, holding("input", { Plasma: 10 })),
  ...COMPACT_TOP.flatMap((id, x) => [duct("TJunctionAlt1", x, 2), reactor(id, x, 2, 0)]),
  ...COMPACT_LOW.flatMap((id, x) => [duct("TJunctionAlt2", x, 1, 2), reactor(id, x, 1, 2)]),
  machine("InlineFilter", 5, 2, 2, only(...COMPACT_TOP, ...COMPACT_LOW)), machine("SmartDispenser", 5, 3),
];

const TEN_TOP = ["Bicaridine", "DexalinPlus", "Puncturase", "Lacerinol", "Inaprovaline"] as const;
const TEN_LOW = ["Dermaline", "Leporazine", "Pyrazine", "Insuzine", "Amoxla"] as const;
/** The guide feeds the nitrogen from a condenser and a canister. Those aren't plumbing, so an input stands in for them. */
export const TEN = [
  ...synths(3, 0, "Carbon", "Oxygen", "Sugar", "Silicon", "Carbon"), ...synths(0, 2, "Iron", "Copper", "Hydrogen", "Phosphorus", "Silicon"),
  duct("TJunctionAlt2", 5, 3), duct("TJunctionAlt2", 5, 2, 3),
  machine("Input", 5, 1, 0, holding("input", { Plasma: 10 })), machine("Input", 5, 0, 0, holding("input", { Nitrogen: 100 })),
  ...TEN_TOP.flatMap((id, x) => [duct("TJunctionAlt2", x, 2), reactor(id, x, 2, 0)]),
  ...TEN_LOW.flatMap((id, x) => [duct("TJunctionAlt1", x, 1, 2), reactor(id, x, 1, 2)]),
  machine("InlineFilter", 6, 3, 1, only(...TEN_TOP, ...TEN_LOW)), machine("SmartDispenser", 7, 3),
];

export const CRYOX = [
  machine("Drain", 0, 0), machine("Tank", 1, 0, 1, holding("tank", { Water: 300, Plasma: 10 })), synth("Oxygen", 1, 1), reactor("Dexalin", 2, 1, 1),
  duct("BendAlt2", 3, 1), duct("BendAlt2", 3, 0, 3), duct("Manifold", 2, 0, 1), reactor("Cryoxadone", 3, 0, 1), machine("SmartDispenser", 4, 0),
];
