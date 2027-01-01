/** The campaign. Every lesson has a finished build that test/lessons.test.ts runs in the engine to prove it can be done. */
import { reagents, recipes } from "../engine/data.ts";
import type { Entity } from "../engine/entity.ts";
import { fromInt } from "../engine/fixed.ts";
import type { World } from "../engine/world.ts";
import { LAYER_NAMES } from "../engine/rpld.ts";
import { leftovers } from "./explain.ts";
import { BIC_DERM, BRUTES, making, type Medicine } from "./community.ts";
import { labelOf } from "./game.ts";

export interface Piece { p: string; x: number; y: number; r: number; [setting: string]: any }
export interface Step { text: string; done: (world: World) => boolean }
export interface Zone { name: string; left: number; right: number; bottom: number; top: number }
export interface Lesson {
  id: string;
  title: string;
  /** What is asked for */
  brief: string;
  /** What to remember, shown once it works */
  learned: string;
  /** Pieces in the bar, besides deconstruct */
  pieces: string[];
  steps: Step[];
  start: Piece[];
  finished: Piece[];
  zones?: Zone[];
  /** Opens the flow panel from the start */
  flow?: true;
  /** Starts the RPLD the way the game does: where you point in the tile picks the layer */
  free?: true;
  /** Heading in the list, on the first lesson of a part */
  part?: string;
  /** Whose build or recipes these are */
  credit?: string;
}

const ROOM = 293.15;
const d = (shape: string, x: number, y: number, r = 0): Piece => ({ p: `PlumbingDuct${shape}`, x, y, r });
const m = (kind: string, x: number, y: number, more: object = {}, r = 0): Piece => ({ p: `Plumbing${kind}`, x, y, r, ...more });
const across = (from: number, to: number, y: number): Piece[] => Array.from({ length: to - from + 1 }, (_, i) => d("Straight", from + i, y, 1));
const holding = (solution: string, contents: Record<string, number>) =>
  ({ s: { [solution]: { contents: Object.entries(contents).map(([id, u]) => [id, fromInt(u)]), temperature: ROOM } } });
const synth = (id: string | null, x: number, y: number, r = 0): Piece => m("Synthesizer", x, y, { sy: { on: true, id } }, r);
const recipe = (targets: Record<string, number>, kelvin = ROOM) =>
  ({ re: { on: true, t: kelvin, ids: Object.entries(targets).map(([id, u]) => [id, fromInt(u)]) } });
const press = (dosage: number) => ({ pr: { enabled: true, dosage, patches: false, pillType: 3, label: "", mixing: false, east: 0, west: 0 } });

const machine = (world: World, x: number, y: number): Entity | undefined => world.at(x, y).find((e) => !e.isDuct);
const held = (world: World, x: number, y: number, id: string): number =>
  [...(machine(world, x, y)?.solutions.values() ?? [])].reduce((sum, s) => sum + s.amountOf(id), 0) / 100;
const any = (world: World, test: (e: Entity) => boolean): boolean => [...world.entities.values()].some(test);
const reactorWith = (...ids: string[]) => (world: World): boolean =>
  any(world, (e) => e.reactor !== undefined && ids.every((id) => (e.reactor!.targets.get(id) ?? 0) > 0));
const synthOf = (...ids: string[]) => (world: World): boolean => ids.every((id) => any(world, (e) => e.synth?.selected === id));
/** The last step of most lessons: enough of one chemical in one machine, and nothing else there. */
const deliver = (text: string, x: number, y: number, id: string, amount: number): Step => ({
  text: `${text} (${amount}u of ${reagents[id].name})`,
  done: (world) => held(world, x, y, id) >= amount
    && [...machine(world, x, y)!.solutions.values()].every((s) => s.contents.every((q) => q.id === id)),
});
const reaches = (x: number, y: number, id: string) => (world: World): boolean => held(world, x, y, id) > 0;

const medicineTop = [synth("Oxygen", -2, 2), synth("Carbon", 0, 2), synth("Sugar", 2, 2),
  d("Bend", -2, 1, 2), d("Straight", -1, 1, 1), d("Fourway", 0, 1), d("Straight", 1, 1, 1), d("Bend", 2, 1, 3)];
const INAPROVALINE = { Oxygen: 20, Carbon: 20, Sugar: 20 };

const fourways = [-2, -1, 0, 1, 2].map((x) => d("Fourway", x, 0));
const twoStepsStart = [synth("Oxygen", -3, 4), synth("Carbon", -1, 4), synth("Sugar", 1, 4),
  d("Bend", -3, 3, 2), d("Straight", -2, 3, 1), d("Fourway", -1, 3), d("Straight", 0, 3, 1), d("Bend", 1, 3, 3),
  m("Reactor", -1, 2, recipe(INAPROVALINE)), m("Output", -1, -2)];
const bayTanks = [m("Tank", -6, 2, holding("tank", { Bicaridine: 120 })), m("Tank", -4, 2, holding("tank", { Kelotane: 120 })),
  m("Tank", -2, 2, holding("tank", { Inaprovaline: 120 })), m("SmartDispenser", 4, 1)];

const RECIPES_BY = "Recipes by Waiter, from Big Fred's complete guide to plumbing";
const BUILD_BY = "Build and recipes by Waiter, from Big Fred's complete guide to plumbing";
const makes = (id: Medicine) => (world: World): boolean => {
  const { ids } = (making(id) as any).re;
  return reactorWith(...ids.map(([what]: [string]) => what))(world);
};
const hot = (id: Medicine) => (world: World): boolean =>
  any(world, (e) => e.reactor !== undefined && makes(id)(world) && e.reactor.temperature >= (making(id) as any).re.t - 0.5);
/** The dispenser has enough of each, and nothing that shouldn't be there. */
const stocked = (text: string, x: number, y: number, amount: number, ...ids: string[]): Step => ({
  text: `${text} (${amount}u of each)`,
  done: (world) => ids.every((id) => held(world, x, y, id) >= amount) && (machine(world, x, y)?.solution("fridge").contents.every((q) => ids.includes(q.id)) ?? false),
});
/** Pieces of a build that are there from the start, by place. */
const without = (build: object[], ...spots: string[]): Piece[] => (build as Piece[]).filter(({ x, y }) => !spots.includes(`${x},${y}`));

const dexalinStart = [synth("Oxygen", -1, 2), m("Input", 0, 2, holding("input", { Plasma: 10 })), m("Output", 0, -2)];
const plusStart = [synth("Oxygen", -1, 2), synth("Carbon", 0, 2), m("Input", 2, 2, holding("input", { Plasma: 10 })), m("Output", 0, -2)];

/** One loop: raw chemicals from the top, reactors in the middle, everything back along the bottom, and a filter as the only way out. */
const loop = (top: Piece[], reactors: [Medicine | "Bruizine", boolean][], allowed: string[]) => {
  const width = top.length;
  const placed = reactors.map(([id], x) => m("Reactor", x, 2, id === "Bruizine" ? BRUIZINE : making(id)));
  const start = [...top, d("Bend", 0, 1, 2), ...Array.from({ length: width - 2 }, (_, i) => d(i + 1 < reactors.length ? "TJunction" : "Straight", i + 1, 1, i + 1 < reactors.length ? 2 : 1)),
    d("Straight", width - 1, 2), m("SmartDispenser", width + 1, 1), ...placed.filter((_, x) => reactors[x][1])];
  return {
    start,
    finished: [...start, m("InlineFilter", width, 1, { f: { on: true, ids: allowed } }, 1), d("TJunction", width - 1, 1, 2), ...placed.filter((_, x) => !reactors[x][1])],
    dispenser: [width + 1, 1] as const,
  };
};
/** The guide leaves bruizine out. 40, 36 and 40 is the largest whole batch that fits in a reactor. */
const BRUIZINE = recipe({ Bicaridine: 40, Lithium: 36, Sugar: 40 });
const cuts = loop(["Carbon", "Oxygen", "Sugar", "Hydrogen"].map((id, x) => synth(id, x, 3)), [["Bicaridine", true], ["Lacerinol", false]], ["Bicaridine", "Lacerinol"]);
const BRUTE = ["Bicaridine", "Lacerinol", "Puncturase", "Bruizine"];
const brutes = loop([...["Carbon", "Oxygen", "Sugar", "Hydrogen"].map((id, x) => synth(id, x, 3)), m("Input", 4, 3, holding("input", { Lithium: 100 }))],
  [["Bicaridine", true], ["Lacerinol", true], ["Puncturase", false], ["Bruizine", false]], BRUTE);
const burns = loop([...["Carbon", "Oxygen", "Silicon", "Phosphorus", "Copper", "Iron"].map((id, x) => synth(id, x, 3)), m("Input", 6, 3, holding("input", { Plasma: 10 }))],
  [["Dermaline", true], ["Leporazine", false], ["Insuzine", false], ["Pyrazine", false]], ["Dermaline", "Leporazine", "Insuzine", "Pyrazine"]);

export const LESSONS: Lesson[] = [
  {
    part: "The basics",
    id: "first-pipe",
    title: "Your first line",
    brief: "The input on the left is full of water. Carry it to the output on the right.",
    learned: "Machines pull, ducts only connect. A blue side gives and a red side takes, about 20u every two seconds.",
    pieces: ["DuctStraight"],
    start: [m("Input", -2, 0, holding("input", { Water: 100 })), m("Output", 2, 0)],
    finished: [m("Input", -2, 0, holding("input", { Water: 100 })), ...across(-1, 1, 0), m("Output", 2, 0)],
    steps: [
      { text: "Turn the straight duct sideways, with the Turn button or a middle click", done: (w) => any(w, (e) => e.isDuct && e.turns % 2 === 1) },
      { text: "Fill the three tiles between the two machines", done: reaches(2, 0, "Water") },
      deliver("Wait for the water to arrive", 2, 0, "Water", 60),
    ],
  },
  {
    id: "corner",
    title: "Around the corner",
    brief: "This time the output isn't in a straight line. Bends join two sides at a right angle.",
    learned: "A duct joins its neighbour only when both ends point at each other. If a line is dead, look for the end that points away.",
    pieces: ["DuctStraight", "DuctBend"],
    start: [m("Input", -2, 2, holding("input", { Water: 100 })), m("Output", 2, -2)],
    finished: [m("Input", -2, 2, holding("input", { Water: 100 })), ...across(-1, 1, 2), d("Bend", 2, 2), d("Straight", 2, 1), d("Straight", 2, 0), d("Straight", 2, -1), m("Output", 2, -2)],
    steps: [
      { text: "Place a bend where the line has to turn", done: (w) => any(w, (e) => e.proto.startsWith("PlumbingDuctBend")) },
      deliver("Join it all up and fill the output", 2, -2, "Water", 60),
    ],
  },
  {
    id: "synthesizer",
    title: "Out of thin air",
    brief: "A synthesizer makes basic chemicals from power. Use one to fill the output with carbon.",
    learned: "A synthesizer holds only 10u, so it gives about 10u every two seconds. Need it faster? Put more of them on the line.",
    pieces: ["Synthesizer", "DuctStraight"],
    start: [m("Output", 0, -1)],
    finished: [synth("Carbon", 0, 1), d("Straight", 0, 0), m("Output", 0, -1)],
    steps: [
      { text: "Place a synthesizer above the output, one tile apart, and join them with a duct", done: (w) => any(w, (e) => e.synth !== undefined) && any(w, (e) => e.isDuct) },
      { text: "Put the RPLD away (empty hand), open the synthesizer and select carbon", done: synthOf("Carbon") },
      deliver("Wait for the output to fill", 0, -1, "Carbon", 60),
    ],
  },
  {
    id: "mix",
    title: "Mix a medicine",
    brief: "Inaprovaline is oxygen, carbon and sugar in equal parts. Only a reactor mixes: ducts and tanks never react.",
    learned: "The reactor pulls exactly what its recipe asks for, waits until it has all of it, and sends only the result out of its blue side.",
    pieces: ["Reactor", "DuctStraight"],
    start: [...medicineTop, m("Output", 0, -2)],
    finished: [...medicineTop, m("Reactor", 0, 0, recipe(INAPROVALINE)), d("Straight", 0, -1), m("Output", 0, -2)],
    steps: [
      { text: "Place a reactor under the four-way duct, with its red side up", done: (w) => any(w, (e) => e.reactor !== undefined) },
      { text: "Open it and add 20u each of oxygen, carbon and sugar", done: reactorWith("Oxygen", "Carbon", "Sugar") },
      { text: "Join the reactor to the output", done: reaches(0, -2, "Inaprovaline") },
      deliver("Collect the medicine", 0, -2, "Inaprovaline", 60),
    ],
  },
  {
    id: "wrong",
    title: "What went wrong?",
    brief: "Somebody built the same thing and nothing comes out. There are three mistakes. The flow panel shows what moves, what doesn't, and why.",
    learned: "Changing what a machine makes doesn't empty it. And when a build is dead, follow one chemical at a time from where it starts. The place where it stops is where the mistake is.",
    pieces: ["DuctStraight", "DuctBend", "Reactor"],
    flow: true,
    start: [synth("Oxygen", -2, 2), synth("Iron", 0, 2), synth("Sugar", 2, 2),
      d("Bend", -2, 1, 2), d("Straight", -1, 1, 1), d("Fourway", 0, 1), d("Straight", 1, 1, 1), d("BendAlt1", 2, 1, 3),
      m("Reactor", 0, 0, recipe(INAPROVALINE)), d("Straight", 0, -1, 1), m("Output", 0, -2)],
    finished: [...medicineTop, m("Reactor", 0, 0, recipe(INAPROVALINE)), d("Straight", 0, -1), m("Output", 0, -2)],
    steps: [
      { text: "One synthesizer makes the wrong chemical", done: synthOf("Oxygen", "Carbon", "Sugar") },
      { text: "The old iron is still inside it and blocks it. Empty it with the plunger", done: (w) => synthOf("Oxygen", "Carbon", "Sugar")(w) && !any(w, (e) => e.synth !== undefined && leftovers(e).length > 0) },
      { text: "The sugar never reaches the reactor", done: (w) => held(w, 0, 0, "Sugar") > 0 || held(w, 0, -2, "Inaprovaline") > 0 },
      { text: "The medicine can't leave the reactor", done: reaches(0, -2, "Inaprovaline") },
      deliver("Get it running", 0, -2, "Inaprovaline", 60),
    ],
  },
  {
    id: "heat",
    title: "Turn up the heat",
    brief: "Some reactions need heat. Hydroxide is oxygen and hydrogen in equal parts, at 310 K or more. The room is at 293 K.",
    learned: "The reactor heats only when the recipe is complete, and it needs power for that. Too cold, and the chemicals just sit there.",
    pieces: ["Reactor", "DuctStraight"],
    start: [synth("Oxygen", -1, 1), synth("Hydrogen", 1, 1), d("TJunction", 0, 1), m("Reactor", 0, 0), d("Straight", 0, -1), m("Output", 0, -2)],
    finished: [synth("Oxygen", -1, 1), synth("Hydrogen", 1, 1), d("TJunction", 0, 1), m("Reactor", 0, 0, recipe({ Oxygen: 20, Hydrogen: 20 }, 320)), d("Straight", 0, -1), m("Output", 0, -2)],
    steps: [
      { text: "Add 20u of oxygen and 20u of hydrogen to the recipe", done: reactorWith("Oxygen", "Hydrogen") },
      { text: "Set the reactor's temperature to 320 K", done: (w) => any(w, (e) => e.reactor !== undefined && e.reactor.temperature >= 310) },
      deliver("Collect the result", 0, -2, "Hydroxide", 40),
    ],
  },
  {
    id: "filter",
    title: "Sort it out",
    brief: "Water and iron got poured into the same input. A filter pulls the chemicals you choose out of its side, which points left here, and sends the rest straight on, which is down.",
    learned: "What you choose goes out of the side, the rest straight on. Both sides need somewhere to go, or it clogs.",
    pieces: ["Filter", "DuctStraight"],
    start: [m("Input", 0, 2, holding("input", { Water: 50, Iron: 50 })), m("Output", -2, 0), m("Output", 0, -2)],
    finished: [m("Input", 0, 2, holding("input", { Water: 50, Iron: 50 })),
      m("Filter", 0, 0, { f: { on: true, ids: ["Iron"] } }), d("Straight", -1, 0, 1), m("Output", -2, 0), d("Straight", 0, -1), m("Output", 0, -2), d("Straight", 0, 1)],
    steps: [
      { text: "Place a filter in the middle, open it and choose iron, before anything reaches it", done: (w) => any(w, (e) => e.filter?.reagents.has("Iron") ?? false) },
      deliver("Join the input on top and the output on the left. Watch the iron turn off to the side", -2, 0, "Iron", 50),
      deliver("Join the output below, where the water comes out", 0, -2, "Water", 50),
    ],
  },
  {
    id: "layers",
    title: "Cross two lines",
    brief: "Iron has to go down, straight across the water line. That line is made of four-way ducts, so any duct beside it on the same layer joins it and mixes. Ducts have three layers, and layers don't touch.",
    learned: "Three separate lines fit on one tile: Primary, Secondary and Tertiary. In a round the RPLD starts in Free mode, so mind the blue dots. A screwdriver moves a duct that is already built to the next layer.",
    pieces: ["DuctStraight"],
    free: true,
    start: [m("Input", -3, 0, holding("input", { Water: 100 })), ...fourways, m("Output", 3, 0),
      m("Input", 0, 2, holding("input", { Iron: 100 })), m("Output", 0, -2)],
    finished: [m("Input", -3, 0, holding("input", { Water: 100 })), ...fourways, m("Output", 3, 0),
      m("Input", 0, 2, holding("input", { Iron: 100 })), d("StraightAlt1", 0, 1), d("StraightAlt1", 0, 0), d("StraightAlt1", 0, -1), m("Output", 0, -2)],
    steps: [
      { text: "Place the ducts on the Secondary layer: click the upper right of the three blue dots, or press the Mode button at the bottom (T) until it says Secondary. Already built one wrong? Use the screwdriver (B)", done: (w) => any(w, (e) => /Alt[12]$/.test(e.proto)) },
      deliver("Run the iron down across the water line", 0, -2, "Iron", 60),
      { text: "The water still arrives alone", done: (w) => held(w, 0, -2, "Iron") >= 60 && held(w, 3, 0, "Water") >= 60 && held(w, 3, 0, "Iron") === 0 },
    ],
  },
  {
    id: "pills",
    title: "Make pills",
    brief: "The tank holds 90u of inaprovaline. Press it into pills of 15u.",
    learned: "The press drops pills in front of it and stops at 30. It presses whatever reaches it, so send it one clean chemical.",
    pieces: ["PillPress", "DuctStraight"],
    start: [m("Tank", 0, 2, holding("tank", { Inaprovaline: 90 }))],
    finished: [m("Tank", 0, 2, holding("tank", { Inaprovaline: 90 })), m("PillPress", 0, 0, press(15)), d("Straight", 0, 1)],
    steps: [
      { text: "Place a pill press under the tank, one tile apart", done: (w) => any(w, (e) => e.press !== undefined) },
      { text: "Open it and set the dosage to 15, before you join it", done: (w) => any(w, (e) => e.press?.dosage === 15) },
      { text: "Join it to the tank and make 5 pills of 15u", done: (w) => any(w, (e) => (e.press?.made.filter((pill) => pill.contents.volume === fromInt(15)).length ?? 0) >= 5) },
    ],
  },
  {
    id: "two-steps",
    title: "One leads to another",
    brief: "Bicaridine is inaprovaline and carbon in equal parts. The first reactor already makes inaprovaline. Feed it to a second one.",
    learned: "Long recipes are reactors in a row, each on its own network. The second reactor asks only for what it needs, so nothing gets mixed up.",
    pieces: ["Reactor", "Synthesizer", "DuctStraight", "DuctTJunction"],
    start: twoStepsStart,
    finished: [...twoStepsStart, d("TJunction", -1, 1, 1), d("Straight", 0, 1, 1), synth("Carbon", 1, 1),
      m("Reactor", -1, 0, recipe({ Inaprovaline: 30, Carbon: 30 })), d("Straight", -1, -1)],
    steps: [
      { text: "Place a T-junction under the first reactor and a second reactor under that", done: (w) => [...w.entities.values()].filter((e) => e.reactor).length > 1 },
      { text: "Bring carbon to the T-junction from a new synthesizer", done: (w) => [...w.entities.values()].filter((e) => e.synth?.selected === "Carbon").length > 1 },
      { text: "Set the second recipe: 30u of inaprovaline, 30u of carbon", done: reactorWith("Inaprovaline", "Carbon") },
      deliver("Join it to the output", -1, -2, "Bicaridine", 60),
    ],
  },
  {
    id: "bay",
    title: "Deliver to the medbay",
    brief: "Medbay wants its medicine from the smart dispenser. Take all three tanks there on a single line.",
    learned: "One line can carry many chemicals, because nothing reacts in a duct. The dispenser sorts them and keeps up to its limit of each.",
    pieces: ["DuctStraight", "DuctBend", "DuctTJunction"],
    zones: [{ name: "Chemistry", left: -7, right: -1, bottom: 0, top: 3 }, { name: "Medbay", left: 3, right: 5, bottom: 0, top: 3 }],
    start: bayTanks,
    finished: [...bayTanks, d("Bend", -6, 1, 2), d("Straight", -5, 1, 1), d("TJunction", -4, 1, 2), d("Straight", -3, 1, 1), d("TJunction", -2, 1, 2), ...across(-1, 3, 1)],
    steps: [
      { text: "Collect the three tanks into one line, with a bend and two T-junctions", done: (w) => [...w.entities.values()].filter((e) => e.proto.startsWith("PlumbingDuctTJunction")).length >= 2 },
      { text: "Run the line through the hallway to the medbay", done: (w) => (machine(w, 4, 1)?.solution("fridge").volume ?? 0) > 0 },
      { text: "Stock 60u each of bicaridine, kelotane and inaprovaline", done: (w) => ["Bicaridine", "Kelotane", "Inaprovaline"].every((id) => held(w, 4, 1, id) >= 60) },
    ],
  },
  {
    id: "shift",
    title: "Your shift",
    brief: "Burn victims are on the way and the medbay is out of dermaline. The floor is empty. It's kelotane, oxygen and phosphorus in equal parts, and kelotane is silicon and carbon.",
    learned: "That is a whole chemistry line, from nothing to the medbay. You can build this in a round.",
    pieces: ["Synthesizer", "Reactor", "DuctStraight", "DuctBend", "DuctTJunction", "DuctFourway"],
    zones: [{ name: "Chemistry", left: -6, right: -1, bottom: -2, top: 5 }, { name: "Medbay", left: 2, right: 4, bottom: -2, top: 5 }],
    start: [m("SmartDispenser", 3, -1)],
    finished: [synth("Silicon", -5, 4), synth("Carbon", -3, 4), d("Bend", -5, 3, 2), d("Straight", -4, 3, 1), d("TJunction", -3, 3, 3),
      m("Reactor", -3, 2, recipe({ Silicon: 20, Carbon: 20 })), d("Fourway", -3, 1), synth("Oxygen", -4, 1), synth("Phosphorus", -2, 1),
      m("Reactor", -3, 0, recipe({ Kelotane: 20, Oxygen: 20, Phosphorus: 20 })), d("Bend", -3, -1, 2), ...across(-2, 2, -1), m("SmartDispenser", 3, -1)],
    steps: [
      { text: "Make kelotane in one reactor", done: reactorWith("Silicon", "Carbon") },
      { text: "Turn it into dermaline in another", done: reactorWith("Kelotane", "Oxygen", "Phosphorus") },
      deliver("Send it to the medbay's dispenser", 3, -1, "Dermaline", 60),
    ],
  },
  {
    part: "The medicines people use",
    id: "dexalin",
    title: "A pinch of plasma",
    brief: "Dexalin treats lack of oxygen. It is oxygen with a pinch of plasma. The input already holds plasma, and it touches the synthesizer, so both share one line.",
    learned: "Plasma is a catalyst here: the reaction needs it but doesn't use it up. The same 1u stays in the reactor for every batch, so a few units last the whole round.",
    pieces: ["Reactor", "DuctStraight"],
    credit: RECIPES_BY,
    start: dexalinStart,
    finished: [...dexalinStart, m("Reactor", 0, 0, making("Dexalin")), d("Straight", 0, 1), d("Straight", 0, -1)],
    steps: [
      { text: "Place a reactor under the input, one tile apart. Its recipe is 1u of plasma and 60u of oxygen", done: makes("Dexalin") },
      { text: "Join it to the input", done: (w) => held(w, 0, 0, "Dexalin") > 0 || held(w, 0, -2, "Dexalin") > 0 },
      deliver("Join it to the output", 0, -2, "Dexalin", 90),
    ],
  },
  {
    id: "dexalin-plus",
    title: "Two steps in one",
    brief: "Dexalin plus is for the worst cases. It is dexalin, carbon and iron. You don't need a second reactor: put everything in one, and the dexalin forms there and goes on reacting.",
    learned: "Reactions follow each other inside a reactor, so a recipe can start from the raw chemicals. Get the amounts right, or the leftovers stay in the way. Machines that touch, blue to blue, need no duct.",
    pieces: ["Synthesizer", "Reactor", "DuctStraight"],
    credit: RECIPES_BY,
    start: plusStart,
    finished: [...plusStart, synth("Iron", 1, 2), m("Reactor", 0, 0, making("DexalinPlus")), d("Straight", 0, 1), d("Straight", 0, -1)],
    steps: [
      { text: "Close the gap between the carbon and the plasma with a synthesizer that makes iron", done: synthOf("Oxygen", "Carbon", "Iron") },
      { text: "Place a reactor with 1u of plasma, 20u of oxygen, 30u of carbon and 30u of iron", done: makes("DexalinPlus") },
      deliver("Join it to the carbon above and to the output below", 0, -2, "DexalinPlus", 90),
    ],
  },
  {
    id: "bic-derm",
    title: "Bicaridine and dermaline",
    brief: "The two everyday medicines, for brute and burn damage. The synthesizers touch, so all five chemicals are on one line. Each reactor takes only what its recipe asks for.",
    learned: "One shared line can feed as many reactors as you want. This is the core of every big medbay set.",
    pieces: ["Reactor", "DuctBend", "DuctTJunction"],
    credit: BUILD_BY,
    start: without(BIC_DERM, "2,1", "2,0", "3,1", "3,0"),
    finished: BIC_DERM as Piece[],
    steps: [
      { text: "Place a reactor beside the silicon, with its red side to it: 60u of carbon, 15u of oxygen, 15u of sugar", done: makes("Bicaridine") },
      { text: "Place another beside the phosphorus: 15u of silicon, 15u of carbon, 30u of oxygen, 30u of phosphorus", done: makes("Dermaline") },
      stocked("Join both to the dispenser", 4, 0, 60, "Bicaridine", "Dermaline"),
    ],
  },
  {
    id: "loop",
    title: "One loop for everything",
    brief: "Lacerinol heals cuts. It needs bicaridine, carbon, hydrogen and 335 K. Here the bottom line goes back to the top, so the bicaridine comes round again and any reactor can take it.",
    learned: "In a loop, everything travels on one line and each reactor picks what it needs. The inline filter is the only way out, and it lets through only what you chose. Forget it, and raw chemicals fill the dispenser.",
    pieces: ["InlineFilter", "Reactor", "DuctTJunction"],
    credit: RECIPES_BY,
    start: cuts.start,
    finished: cuts.finished,
    steps: [
      { text: "Place an inline filter beside the dispenser, with its blue side to it, and choose bicaridine and lacerinol", done: (w) => any(w, (e) => ["Bicaridine", "Lacerinol"].every((id) => e.inline?.reagents.has(id))) },
      { text: "Close the loop with the T-junction in the gap", done: (w) => w.allAt(3, 1).some((e) => e.proto.startsWith("PlumbingDuctTJunction")) },
      { text: "Place the second reactor: 30u of bicaridine, 30u of carbon, 30u of hydrogen, at 335 K", done: hot("Lacerinol") },
      stocked("Fill the dispenser", ...cuts.dispenser, 60, "Bicaridine", "Lacerinol"),
    ],
  },
  {
    id: "brutes",
    title: "The brute set",
    brief: "Bruizine heals bruises and puncturase heals bullet and stab wounds. Synthesizers can't make lithium, so for bruizine you bring it from the chem dispenser. Here the input already holds 100u.",
    learned: "Bicaridine for everything, lacerinol for cuts, puncturase for piercing, bruizine for blunt. Lithium runs out: every 40u of bruizine takes 18u. When the input is empty, the other three go on without it.",
    pieces: ["InlineFilter", "Reactor", "DuctTJunction"],
    credit: "Lacerinol and puncturase recipes by Waiter, from Big Fred's complete guide to plumbing",
    start: brutes.start,
    finished: brutes.finished,
    steps: [
      { text: "Place the inline filter beside the dispenser and choose bicaridine, lacerinol, puncturase and bruizine", done: (w) => any(w, (e) => BRUTE.every((id) => e.inline?.reagents.has(id))) },
      { text: "Close the loop with the T-junction in the gap", done: (w) => w.allAt(4, 1).some((e) => e.proto.startsWith("PlumbingDuctTJunction")) },
      { text: "Puncturase: 50u of bicaridine, 25u of oxygen, 25u of hydrogen, at 325 K", done: hot("Puncturase") },
      { text: "Bruizine: 40u of bicaridine, 36u of lithium, 40u of sugar", done: reactorWith("Bicaridine", "Lithium", "Sugar") },
      stocked("Fill the dispenser", ...brutes.dispenser, 60, ...BRUTE),
    ],
  },
  {
    id: "burns",
    title: "The burn set",
    brief: "Insuzine is for shocks and pyrazine for the worst burns. Both need leporazine, and all three need heat. Same loop as before, with three reactors to add.",
    learned: "Long chains sort themselves out in a loop: leporazine first, then the two that need it. If one never starts, look at what it is waiting for. In a round you put the plasma in by hand.",
    pieces: ["InlineFilter", "Reactor", "DuctTJunction"],
    credit: RECIPES_BY,
    start: burns.start,
    finished: burns.finished,
    steps: [
      { text: "Place the inline filter beside the dispenser and choose dermaline, leporazine, insuzine and pyrazine", done: (w) => any(w, (e) => ["Dermaline", "Leporazine", "Insuzine", "Pyrazine"].every((id) => e.inline?.reagents.has(id))) },
      { text: "Leporazine: 1u of plasma, 20u of iron, 20u of silicon, 40u of copper, at 310 K", done: hot("Leporazine") },
      { text: "Insuzine: 30u of leporazine, 45u of silicon, 15u of carbon, at 433 K", done: hot("Insuzine") },
      { text: "Pyrazine: 30u of leporazine, 30u of dermaline, 30u of carbon, at 540 K", done: hot("Pyrazine") },
      stocked("Close the loop and fill the dispenser", ...burns.dispenser, 60, "Dermaline", "Leporazine", "Insuzine", "Pyrazine"),
    ],
  },
  {
    id: "under",
    title: "Under the machine",
    brief: "The brute set without a filter. The buffer gives bicaridine to the dispenser and also back to the synthesizers, through a duct hidden under the puncturase reactor.",
    learned: "Each side of a machine joins the oldest piece on the next tile, so hidden ducts go first. If a buffer ignores your duct, take out the machine on top, and place the duct before it. You can now read any build in the Builds window.",
    pieces: ["DuctBend", "DuctManifold", "Reactor"],
    credit: BUILD_BY,
    free: true,
    start: without(BRUTES, "2,2", "2,1"),
    finished: [...without(BRUTES, "2,2", "2,1"), ...(BRUTES as Piece[]).filter(({ x, y }) => x === 2 && (y === 1 || y === 2))],
    steps: [
      { text: "In the gap beside the buffer, place a bend on the Tertiary layer, from the buffer down: the lower left dot", done: (w) => w.allAt(2, 2).some((e) => e.proto === "PlumbingDuctBendAlt2") },
      { text: "Place a manifold under it. It joins the three layers", done: (w) => w.allAt(2, 1).some((e) => e.manifold !== null) },
      { text: "Place a reactor on top of the bend, red side down: 50u of bicaridine, 25u of oxygen, 25u of hydrogen, at 325 K", done: hot("Puncturase") },
      stocked("Fill the dispenser", 0, 3, 60, "Bicaridine", "Lacerinol", "Puncturase"),
    ],
  },
];

/** What to do next to get closer to the finished build, one thing at a time. */
export interface Hint {
  text: string;
  x: number;
  y: number;
  turns: number;
  /** The piece to place, or else the tool to use */
  proto?: string;
  tool?: "hand" | "plunger" | "screwdriver" | "deconstruct";
}

const shapeOf = (proto: string): string => proto.replace(/Alt\d$/, "");
export const layerOf = (proto: string): number => Number(/Alt(\d)$/.exec(proto)?.[1] ?? 0);
export const sameWay = (piece: { p: string; r: number }, turns: number): boolean => {
  if (piece.p.includes("Fourway") || piece.p === "PlumbingInput" || piece.p === "PlumbingOutput" || piece.p === "PlumbingSmartDispenser") return true;
  return /DuctStraight|DuctManifold/.test(piece.p) ? piece.r % 2 === turns % 2 : piece.r === turns;
};
/** A manifold joins every layer, so the layer it was built on makes no difference. */
export const samePiece = (a: string, b: string): boolean => a === b || (a.includes("DuctManifold") && shapeOf(a) === shapeOf(b));

function settingHint(entity: Entity, piece: Piece): Pick<Hint, "text" | "tool"> | null {
  const name = (id: string) => reagents[id].name;
  const open = (text: string) => ({ text, tool: "hand" as const });
  if (piece.sy && entity.synth!.selected !== piece.sy.id) return open(`Open this synthesizer and select ${name(piece.sy.id)}.`);
  const old = leftovers(entity);
  if (old.length) return { text: `This still holds ${[...new Set(old)].map(name).join(", ")} from before and is blocked. Empty it with the plunger.`, tool: "plunger" };
  if (piece.f && piece.f.ids.some((id: string) => !(entity.filter ?? entity.inline)!.reagents.has(id))) return open(`Open this filter and add ${piece.f.ids.map(name).join(", ")}.`);
  if (piece.pr && entity.press!.dosage !== piece.pr.dosage) return open(`Open this press and set the dosage to ${piece.pr.dosage}.`);
  if (piece.re) {
    const missing = piece.re.ids.find(([id, amount]: [string, number]) => entity.reactor!.targets.get(id) !== amount);
    if (missing) return open(`Open this reactor and add ${missing[1] / 100}u of ${name(missing[0])}.`);
    if (Math.abs(entity.reactor!.temperature - piece.re.t) > 0.5) return open(`Open this reactor and set its temperature to ${piece.re.t} K.`);
  }
  return null;
}

export function nextHint(lesson: Lesson, world: World): Hint | null {
  const matches = (piece: Piece) => world.allAt(piece.x, piece.y).find((e) => e.anchored && samePiece(e.proto, piece.p) && sameWay(piece, e.turns));
  const wanted = (e: Entity) => lesson.finished.some((piece) => piece.x === e.x && piece.y === e.y && matches(piece) === e);
  for (const piece of lesson.finished) {
    const { x, y, r: turns, p: proto } = piece;
    const there = matches(piece);
    const label = labelOf(recipes.find((recipe) => recipe.prototype === shapeOf(proto))!);
    const layer = LAYER_NAMES[layerOf(proto)];
    if (!there) {
      const wrong = world.allAt(x, y).find((e) => !wanted(e));
      const moved = wrong && lesson.finished.find((p) => p.x === x && p.y === y && !matches(p) && shapeOf(p.p) === shapeOf(wrong.proto) && sameWay(p, wrong.turns));
      if (moved) return { text: `This duct is on the ${LAYER_NAMES[layerOf(wrong.proto)]} layer. Use the screwdriver (B) on it until it is on ${LAYER_NAMES[layerOf(moved.p)]}.`, x, y, turns: 0, tool: "screwdriver" };
      if (wrong) return { text: `This ${wrong.def.name} doesn't fit here: it is ${wrong.proto === proto ? "turned the wrong way" : "the wrong piece or layer"}. Deconstruct it.`, x, y, turns: 0, tool: "deconstruct" };
      return { text: `Place this ${label} here${layerOf(proto) ? `, on the ${layer} layer: the ${layerOf(proto) === 1 ? "upper right" : "lower left"} blue dot, or Mode: ${layer}` : ""}.`, x, y, proto, turns };
    }
    const setting = settingHint(there, piece);
    if (setting) return { ...setting, x, y, turns: 0 };
  }
  return null;
}

export const pieceIds = (lesson: Lesson): string[] => lesson.pieces.map((id) => `PlumbingRpld${id}`);
export const isDone = (lesson: Lesson, world: World): boolean => lesson.steps.every((s) => s.done(world));
