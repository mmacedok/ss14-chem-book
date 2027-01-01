/**
 * The machines you work with by hand, with a container in them: dispensers, ChemMasters, grinders, mixers and the hotplate.
 * Ported from ReagentDispenserSystem, ChemMasterSystem, ReagentGrinderSystem, MaterialReclaimerSystem,
 * SolutionContainerMixerSystem and SolutionHeaterSystem.
 */
import { grindables, type VesselKind } from "./data.ts";
import { GRINDER_ROOM, type Entity } from "./entity.ts";
import { div, fromDouble, fromInt, mul, type Cents } from "./fixed.ts";
import { addReagent, addThermalEnergy, addWhole, updateChemicals } from "./reactions.ts";
import { Solution } from "./solution.ts";
import { accepts, Vessel } from "./vessels.ts";
import { SECOND, TICK, type World } from "./world.ts";

const f32 = Math.fround;

/** Why something did nothing, as the key of the game's text, or null when it worked. */
export type Refusal = string | null;

const busy = ({ mixer, grinder }: Entity): boolean => (mixer?.end ?? null) !== null || (grinder?.program ?? null) !== null;

/** Puts a container in a slot. What was there comes back out, or null. Undefined when it doesn't go in. */
export function insert(entity: Entity, name: string, vessel: Vessel): Vessel | null | undefined {
  const slot = entity.slots.get(name);
  if (!slot || !accepts(slot, vessel.kind) || busy(entity)) return undefined;
  const before = slot.vessel;
  slot.vessel = vessel;
  return before;
}

/** Takes the container out. Nothing leaves a machine while it spins or grinds. */
export function eject(entity: Entity, name: string): Vessel | null {
  const slot = entity.slots.get(name);
  if (!slot?.vessel || busy(entity)) return null;
  const { vessel } = slot;
  slot.vessel = null;
  return vessel;
}

/** One game tick of a machine with a container in it. */
export function updateBench(entity: Entity, world: World): void {
  const { mixer, grinder, heater } = entity;
  if (mixer) {
    if (mixer.end !== null && world.time >= mixer.end) {
      mixer.end = null;
      const vessel = entity.beaker!.vessel;
      if (vessel) updateChemicals(vessel.solution, world.watch(entity), mixer.ways);
    }
    entity.running = mixer.end !== null;
  }
  if (grinder) {
    if (grinder.program && world.time >= grinder.end) finishGrinding(entity, world);
    entity.running = grinder.program !== null;
  }
  if (heater !== undefined) {
    const vessel = entity.beaker!.vessel;
    entity.running = vessel !== null && world.powered;
    if (entity.running) addThermalEnergy(vessel!.solution, f32(heater * f32(TICK / SECOND)), world.watch(entity));
  }
}

/** The mixers stop without mixing. A grinder that is already running doesn't look at the power. */
export function powerLost({ mixer }: Entity): void {
  if (mixer) mixer.end = null;
}

export function startMixing(entity: Entity, world: World): Refusal {
  const mixer = entity.mixer!;
  if (mixer.end !== null) return null;
  if (!world.powered) return "solution-container-mixer-no-power";
  if (!entity.beaker!.vessel) return "solution-container-mixer-popup-nothing-to-mix";
  mixer.end = world.time + mixer.seconds * SECOND;
  entity.running = true;
  return null;
}

// --- Dispensers ---

export const DISPENSE_AMOUNTS = [1, 5, 10, 15, 20, 30, 40, 60, 120];

/** From one of the bottles inside, or made from the power cell. All or nothing for what doesn't fit. */
export function dispense(entity: Entity, id: string, world: World): { refusal: Refusal; amount: Cents } {
  const dispenser = entity.dispenser!;
  const into = entity.beaker!.vessel?.solution;
  const amount = fromInt(dispenser.amount);
  const no = (refusal: string) => ({ refusal, amount: 0 });
  if (!into) return no("reagent-dispenser-window-no-container-loaded-text");
  if (into.available < amount) return no("reagent-dispenser-component-cannot-fit-message");
  const jug = dispenser.jugs.find((j) => j.id === id);
  if (jug) {
    const taken = Math.min(amount, jug.left);
    if (taken <= 0) return { refusal: null, amount: 0 };
    jug.left -= taken;
    const poured = new Solution();
    poured.add(id, taken);
    addWhole(into, poured, world.watch(entity));
    return { refusal: null, amount: taken };
  }
  if (!Object.hasOwn(dispenser.costs, id)) return { refusal: null, amount: 0 };
  if (!world.useBattery(dispenser, f32(dispenser.costs[id] * dispenser.amount))) return no("reagent-dispenser-popup-no-energy");
  addReagent(into, id, amount, world.watch(entity));
  return { refusal: null, amount };
}

// --- ChemMaster ---

export const MASTER_AMOUNTS = [1, 5, 10, 15, 20, 30, 40, 60, 120];

/** Moves or throws away some of a reagent, out of the buffer or out of the beaker. */
export function masterMove(entity: Entity, id: string, amount: Cents, fromBuffer: boolean, world: World): void {
  const buffer = entity.solution("buffer");
  const beaker = entity.beaker!.vessel?.solution;
  const from = fromBuffer ? buffer : beaker;
  if (!from) return;
  if (entity.master!.discard) {
    from.remove(id, amount, fromBuffer);
    updateChemicals(from, world.watch(entity));
    return;
  }
  const to = fromBuffer ? beaker : buffer;
  if (!to) return;
  const moved = from.remove(id, Math.min(amount, to.available), fromBuffer);
  updateChemicals(from, world.watch(entity));
  addReagent(to, id, moved, world.watch(entity));
}

/** What its pills and bottles are filled from, mixed evenly, or why it can't. */
function withdraw(entity: Entity, needed: Cents, world: World): Solution | string {
  const { internal } = entity.master!;
  const from = internal ? entity.solution("buffer") : entity.beaker!.vessel?.solution;
  if (!from) return "chem-master-window-no-beaker-text";
  if (from.volume <= 0) return internal ? "chem-master-window-buffer-empty-text" : "chem-master-window-beaker-empty-text";
  if (needed > from.volume) return internal ? "chem-master-window-buffer-low-text" : "chem-master-window-beaker-low-text";
  const taken = from.split(needed);
  updateChemicals(from, world.watch(entity));
  return taken;
}

/** Pills into a canister, patches into a pack, or liquid into a bottle: whatever is in the output slot. */
export function pack(entity: Entity, dosage: number, count: number, world: World): Refusal {
  const master = entity.master!;
  const out = entity.slots.get("outputSlot")!.vessel;
  if (!out) return "chem-master-window-no-output-container-loaded-text";
  const { kind } = out;
  if (kind.units) {
    const amount = fromInt(dosage);
    if (amount <= 0 || amount > out.solution.available) return "chem-master-window-create-bottle-full-tooltip";
    const taken = withdraw(entity, amount, world);
    if (typeof taken === "string") return taken;
    out.label = master.label;
    addWhole(out.solution, taken, world.watch(entity));
    return null;
  }
  const patch = kind.tags.includes("PatchPack");
  const most = patch ? master.limit.patch : master.limit.pill;
  if (out.pills.length >= kind.holds) return patch ? "chem-master-window-create-patch-full-tooltip" : "chem-master-window-create-pill-full-tooltip";
  const number = Math.min(count, kind.holds - out.pills.length);
  if (number <= 0 || dosage <= 0 || dosage > most) return null;
  const taken = withdraw(entity, fromInt(dosage * number), world);
  if (typeof taken === "string") return taken;
  out.label = master.label;
  for (let i = 0; i < number; i++) out.pills.push({ patch, type: master.pillType, label: master.label, contents: taken.split(fromInt(dosage)) });
  return null;
}

// --- Grinders ---

const solutionFrom = (reagents: [string, number][], pieces = 1): Solution => {
  const solution = new Solution();
  for (const [id, units] of reagents) solution.add(id, mul(fromDouble(units), fromInt(pieces)));
  return solution;
};

/** Puts something in the chamber. A stack counts as one thing. */
export function feed(entity: Entity, id: string, count = 1): boolean {
  const { items, program } = entity.grinder!;
  if (program || items.length >= GRINDER_ROOM || !grindables.has(id)) return false;
  items.push({ id, count: grindables.get(id)!.stack ? count : 1 });
  return true;
}

const GRINDING = 3.5; // seconds

/** Runs only if everything in the chamber can be ground, or juiced. */
export function startGrinding(entity: Entity, program: "grind" | "juice", world: World): Refusal {
  const grinder = entity.grinder!;
  if (grinder.program) return null;
  if (!world.powered) return "solution-container-mixer-no-power";
  if (!grinder.items.length || !entity.beaker!.vessel) return "solution-container-mixer-popup-nothing-to-mix";
  if (grinder.items.some(({ id }) => !grindables.get(id)![program].length)) return program === "grind" ? "not-all-grind" : "not-all-juice";
  grinder.program = program;
  grinder.end = world.time + GRINDING * SECOND;
  entity.running = true;
  return null;
}

function finishGrinding(entity: Entity, world: World): void {
  const grinder = entity.grinder!;
  const program = grinder.program!;
  grinder.program = null;
  const into = entity.beaker!.vessel?.solution;
  if (!into) return;
  const left: typeof grinder.items = [];
  for (const { id, count } of grinder.items) {
    const item = grindables.get(id)!;
    const one = solutionFrom(item[program]);
    let pieces = 1;
    if (item.stack) {
      const total = one.volume * count;
      pieces = total > 0 ? Math.trunc(mul(fromInt(count), Math.min(div(into.available, total) + 1, 100)) / 100) : 0;
    } else if (one.volume > into.available) pieces = 0;
    if (pieces > 0) addWhole(into, solutionFrom(item[program], pieces), world.watch(entity));
    if (pieces < count) left.push({ id, count: count - pieces });
  }
  grinder.items = left;
}

/**
 * Something falls into the industrial grinder. It grinds at once, and gives all of it: its efficiency only counts for materials.
 * A whole stack gives no more than one piece, so things are best sent in one by one. What no longer fits is lost,
 * and only a tank that is already full spills on the floor.
 */
export function reclaim(entity: Entity, id: string, world: World): Refusal {
  const item = grindables.get(id)!;
  if (!world.powered) return "solution-container-mixer-no-power";
  if (!entity.reclaimer!.enabled) return "reclaimer-off";
  const made = solutionFrom(item.grind);
  if (made.volume <= 0) return "not-all-grind";
  const into = entity.solution("solution");
  const amount = Math.min(made.volume, into.available);
  if (amount <= 0) world.puddles.spill(entity.x, entity.y, made);
  else {
    into.addSolution(made.split(amount));
    updateChemicals(into, world.watch(entity));
  }
  return null;
}

/** A fresh container of a kind, as the sandbox hands them out. */
export const fresh = (kind: VesselKind): Vessel => new Vessel(kind);
