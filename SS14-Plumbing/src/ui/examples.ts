import { BIC_DERM, BRUTES, BURNS, COMPACT, CRYOX, FULL, TEN } from "./community.ts";

/** Ready-made builds. Every one is run by test/examples.test.ts and names who made it. */
export interface Example { name: string; note: string; author: string; link?: string; build: object[] }

const duct = (shape: string, x: number, y: number, r = 0) => ({ p: `PlumbingDuct${shape}`, x, y, r });
const synth = (id: string, x: number, y: number) => ({ p: "PlumbingSynthesizer", x, y, r: 0, sy: { on: true, id } });

const GUIDE = "Waiter, from Big Fred's complete guide to plumbing";

export const EXAMPLES: Example[] = [
  {
    name: "First line",
    note: "Pour a container into the input, then fill it again at the output.",
    author: "SS14 Plumbing",
    build: [
      { p: "PlumbingInput", x: -2, y: 0, r: 0, s: { input: { contents: [["Water", 10000]], temperature: 293.15 } } },
      duct("Straight", -1, 0, 1), duct("Straight", 0, 0, 1), duct("Straight", 1, 0, 1),
      { p: "PlumbingOutput", x: 2, y: 0, r: 0 },
    ],
  },
  {
    name: "Inaprovaline pills",
    note: "Three synthesizers feed one reactor, and a press turns the result into 15u pills.",
    author: "SS14 Plumbing",
    build: [
      synth("Oxygen", -2, 2), synth("Carbon", 0, 2), synth("Sugar", 2, 2),
      duct("Bend", -2, 1, 2), duct("Straight", -1, 1, 1), duct("Fourway", 0, 1), duct("Straight", 1, 1, 1), duct("Bend", 2, 1, 3),
      {
        p: "PlumbingReactor", x: 0, y: 0, r: 0,
        re: { on: true, t: 293.15, ids: [["Oxygen", 2000], ["Carbon", 2000], ["Sugar", 2000]] },
      },
      duct("Straight", 0, -1),
      { p: "PlumbingPillPress", x: 0, y: -2, r: 0, pr: { enabled: true, dosage: 15, patches: false, pillType: 3, label: "Inaprovaline 15u", mixing: false, east: 0, west: 0 } },
    ],
  },
  {
    name: "Bicaridine and dermaline",
    note: "The two everyday medicines, for brute and burn damage. The synthesizers touch, so they share one line without any ducts.",
    author: GUIDE, build: BIC_DERM,
  },
  {
    name: "Brutes only",
    note: "Bicaridine, lacerinol for cuts and puncturase for piercing. A buffer sends part of the bicaridine back to the other two.",
    author: GUIDE, build: BRUTES,
  },
  {
    name: "Burns only",
    note: "Dermaline, leporazine, insuzine for shocks and pyrazine for the worst burns. The input holds the plasma.",
    author: GUIDE, build: BURNS,
  },
  {
    name: "Cryoxadone",
    note: "For the cryo tubes. The tank already holds water and plasma, and the drain takes in more if you spill it there.",
    author: GUIDE, build: CRYOX,
  },
  {
    name: "Full set without filters",
    note: "Nine medicines in the dispenser. Mind the ducts hidden under the buffers.",
    author: GUIDE, build: FULL,
  },
  {
    name: "Compact set with a filter",
    note: "Eight medicines on one loop. The inline filter lets only finished ones into the dispenser.",
    author: GUIDE, build: COMPACT,
  },
  {
    name: "Ten reactors",
    note: "Ten medicines, amoxla included. The guide gets nitrogen from a condenser and a gas canister. Here an input stands in for them.",
    author: GUIDE, build: TEN,
  },
];
