/** Says in plain words what a duct or machine is doing, or what it is waiting for. */
import { gases, reactions, reagents } from "../engine/data.ts";
import type { Entity } from "../engine/entity.ts";
import { fromInt, toFloat } from "../engine/fixed.ts";
import { MAX_PILLS_ON_TILE, mixTargets, outletsOf } from "../engine/machines.ts";
import { E, N, offset, S, W, type PlumbingNode } from "../engine/nodes.ts";
import { fullyReact } from "../engine/reactions.ts";
import { chances, mixed } from "./chances.ts";
import { Solution } from "../engine/solution.ts";
import type { World } from "../engine/world.ts";
import { units } from "./dom.ts";

/** `stuck`: worth reporting if it lasts */
export interface Note { kind: "good" | "wait" | "bad"; text: string; stuck?: true }

const WAYS: Record<number, string> = { [N]: "up", [S]: "down", [E]: "right", [W]: "left" };
const good = (text: string): Note => ({ kind: "good", text });
const wait = (text: string): Note => ({ kind: "wait", text });
const stuck = (text: string): Note => ({ kind: "wait", text, stuck: true });
const bad = (text: string): Note => ({ kind: "bad", text });
const nameOf = (id: string): string => reagents[id].name;
const list = (names: string[]): string => [...new Set(names)].join(", ");

function explainDuct(entity: Entity): Note[] {
  const nets = [...new Set(entity.nodes.map((n) => n.net).filter((net) => net !== null))];
  const owners = [...new Set(nets.flatMap((net) => net.nodes.map((n) => n.owner as Entity)))];
  const members = nets.flatMap((net) => net.nodes.map((n) => ({ owner: n.owner as Entity, name: n.name })));
  const givers = members.filter(({ owner, name }) => owner.outlet?.names.includes(name)).map(({ owner }) => owner.def.name);
  const takers = members.filter(({ owner, name }) => !owner.isDuct && !owner.outlet?.names.includes(name)).map(({ owner }) => owner.def.name);
  return [
    good(`Part of a network of ${owners.length} piece${owners.length === 1 ? "" : "s"}. Ducts hold nothing: machines pull straight through them.`),
    givers.length ? good(`Gives: ${list(givers)}.`) : wait("Nothing gives reagents to this network. Connect a blue outlet."),
    takers.length ? good(`Takes: ${list(takers)}.`) : wait("Nothing pulls from this network. Connect a red inlet."),
  ];
}

/** What each machine is called: by its chemical if it makes one, and by number if there are several alike. */
export function labelsOf(world: World): Map<Entity, string> {
  const labels = new Map<Entity, string>();
  const alike = new Map<string, Entity[]>();
  for (const e of world.entities.values()) {
    if (e.isDuct) continue;
    const short = e.def.name.replace(/^plumbing /, "").replace("inline plumbing ", "inline ");
    const made = e.synth?.selected ?? (e.condenser?.gas ? gases[e.condenser.gas].reagent : null);
    const label = made ? `${nameOf(made)} ${short}` : short;
    alike.set(label, [...(alike.get(label) ?? []), e]);
  }
  for (const [label, same] of alike) same.forEach((e, i) => labels.set(e, same.length > 1 ? `${label} ${i + 1}` : label));
  return labels;
}

const isJoined = (entity: Entity, node: PlumbingNode): boolean => [...node.reachable].some((n) => n.owner !== entity);

/** What stands next to a side of a machine, joined or not. */
const facing = ({ owner, dir }: PlumbingNode, world: World): Entity | undefined => {
  const [dx, dy] = offset(dir);
  return world.at(owner.x + dx, owner.y + dy)[0];
};

/** Why a side of a machine touches nothing: often the duct is there, but points somewhere else. */
function unjoined(node: PlumbingNode, world: World): string {
  const near = facing(node, world);
  if (!near) return "isn't connected to anything.";
  return near.isDuct ? "has a duct next to it that doesn't point at it. Turn the duct or use another shape."
    : `faces the ${near.def.name}, but there is no connection on that side of it.`;
}

/** Null when the inlet has something to pull right now. */
function supplyProblem(entity: Entity, node: string, world: World, wanted?: string[]): Note | null {
  const inlet = entity.nodes.find((n) => n.name === node);
  if (!inlet) return null;
  if (!inlet.net || !isJoined(entity, inlet)) return bad(`The inlet (red) ${unjoined(inlet, world)}`);
  const sources = outletsOf(inlet.net, entity);
  if (!sources.length) return bad("The inlet is connected, but no outlet (blue) feeds that network.");
  const offered = new Set(sources.flatMap(({ owner, node: outlet }) =>
    owner.outletSolution(outlet).contents.filter((q) => owner.allowsPull(outlet, q.id)).map((q) => q.id)));
  if (!wanted) return offered.size ? null : stuck("The machines feeding it have nothing to give yet.");
  const missing = wanted.filter((id) => !offered.has(id));
  return missing.length ? stuck(`Waiting for ${list(missing.map(nameOf))}: nothing on its network has it right now.`) : null;
}

function explainInlets(entity: Entity, world: World): Note[] {
  const notes = entity.inlet!.names.map((name) => supplyProblem(entity, name, world));
  if (notes.includes(null)) return [];
  return [notes.find((n) => n!.kind === "wait") ?? notes.find((n) => !n!.text.startsWith("The inlet (red)")) ?? notes[0]!];
}

/** What the recipe in a reactor turns into, worked out before anything flows. */
export function expected(entity: Entity): Note | null {
  const { targets, temperature } = entity.reactor!;
  if (!targets.size) return null;
  const batch = new Solution(entity.solution("buffer").maxVolume);
  for (const [id, amount] of targets) batch.add(id, amount);
  batch.temperature = temperature;
  if (fullyReact(batch)) {
    const made = batch.contents.filter((q) => !targets.has(q.id));
    return good(`This recipe should make ${made.map((q) => `${units(q.amount)}u ${nameOf(q.id)}`).join(" and ") || "nothing that leaves the reactor"} each time.`);
  }
  const cold = reactions.find((r) => !r.mixer && r.minTemp > temperature && r.reactants.every(({ id }) => targets.has(id)));
  if (cold) return bad(`Too cold: ${list(cold.products.map((p) => nameOf(p.id)))} needs at least ${cold.minTemp} K, and this is set to ${temperature.toFixed(1)} K.`);
  const [close] = reactions.filter((r) => !r.mixer && r.reactants.length > 1)
    .map((r) => ({ r, missing: r.reactants.filter(({ id }) => !targets.has(id)) }))
    .filter(({ r, missing }) => missing.length === 1 && r.reactants.length - 1 === targets.size);
  return bad(`Nothing in this recipe reacts.${close ? ` With ${nameOf(close.missing[0].id)} it would make ${list(close.r.products.map((p) => nameOf(p.id)))}.` : ""}`);
}

function explainReactor(entity: Entity, world: World): Note[] {
  const { enabled, targets, temperature } = entity.reactor!;
  const buffer = entity.solution("buffer");
  const output = entity.solution("output");
  if (!enabled) return [bad("Disabled in its window.")];
  if (output.available <= 0) {
    const outlet = entity.nodes.find((n) => n.name === "outlet")!;
    const taken = outlet.net?.nodes.some(({ owner, name }) => owner !== entity && (owner as Entity).inlet?.names.includes(name));
    return [taken ? wait("Full for now. It goes on when something on its line takes more.") : bad("The output is full. Something has to pull from its blue outlet.")];
  }
  if (!targets.size) return [bad("No recipe. Add the reagents and amounts in its window.")];
  const needs = [...targets].filter(([id, target]) => buffer.amountOf(id) < target);
  const outcome = expected(entity)!;
  if (needs.length) {
    const notes = [outcome, wait(`Collecting: ${needs.map(([id, target]) => `${nameOf(id)} ${units(buffer.amountOf(id))}/${units(target)}u`).join(", ")}.`)];
    if (buffer.available <= 0) notes.push(bad("The chamber is full, so the rest of the recipe can't come in."));
    const problem = supplyProblem(entity, "inlet", world, needs.map(([id]) => id));
    return problem ? [...notes, problem] : notes;
  }
  const near = Math.abs(buffer.temperature - temperature) <= 0.5;
  if (!near && !world.powered) return [outcome, bad(`Needs power to reach ${temperature.toFixed(1)} K.`)];
  if (!near) return [outcome, wait(`Heating: ${buffer.temperature.toFixed(1)} K of ${temperature.toFixed(1)} K.`)];
  return [outcome];
}

function explainPress(entity: Entity, world: World): Note[] {
  const press = entity.press!;
  if (!press.enabled) return [bad("Disabled in its window.")];
  if (press.made.length >= MAX_PILLS_ON_TILE) return [bad(`${MAX_PILLS_ON_TILE} on the floor in front of it. Collect them to go on.`)];
  const notes = [good(`Made so far: ${press.made.length}.`)];
  if (!press.mixing) {
    notes.push(wait(`Next at ${press.dosage}u: ${units(entity.solution("buffer").volume)}u in.`));
    return [...notes, ...explainInlets(entity, world)];
  }
  if (press.east + press.west <= 0) return [...notes, bad("Mixing is on, but the ratio was never set.")];
  const targets = mixTargets(press);
  for (const side of ["west", "east"] as const) {
    if (press[side] <= 0) continue;
    const [solution, node] = side === "east" ? ["stagingEast", "mixingInletEast"] : ["stagingWest", "mixingInletWest"];
    const held = entity.solution(solution).volume;
    if (held >= targets[side]) continue;
    const problem = supplyProblem(entity, node, world);
    notes.push(wait(`${side === "east" ? "East" : "West"} side: ${units(held)}/${units(targets[side])}u.${problem ? ` ${problem.text}` : ""}`));
  }
  return notes;
}

/** Chemicals a machine took in before its settings changed. It no longer lets them out, so they block it. */
export function leftovers(entity: Entity): string[] {
  const { synth, filter } = entity;
  if (synth) return synth.selected === null ? [] : entity.solution("buffer").contents.map((q) => q.id).filter((id) => id !== synth.selected);
  if (!filter) return [];
  return entity.outlet!.names.flatMap((node) => entity.outletSolution(node).contents.map((q) => q.id).filter((id) => !entity.allowsPull(node, id)));
}

function explainLeftovers(entity: Entity): Note[] {
  const old = leftovers(entity);
  return old.length ? [bad(`Blocked: it still holds ${list(old.map(nameOf))} from before its settings changed, and won't let it out. Empty it with the plunger.`)] : [];
}

function explainSynthesizer(entity: Entity, world: World): Note[] {
  const synth = entity.synth!;
  if (!synth.enabled) return [bad("Disabled in its window.")];
  if (synth.selected === null) return [bad("No reagent selected. Pick one in its window.")];
  const notes = explainLeftovers(entity);
  if (!world.powered) notes.push(bad("No power: the battery isn't charging."));
  const buffer = entity.solution("buffer");
  if (notes.some((n) => n.text.startsWith("Blocked"))) return notes;
  if (buffer.available <= 0) notes.push(wait(`Full of ${nameOf(synth.selected)}, ready to be pulled.`));
  else if (world.batteryCharge(synth) < synth.costs[synth.selected]) notes.push(bad("The battery is flat."));
  else notes.push(good(`Making ${nameOf(synth.selected)}.`));
  return notes;
}

function explainCondenser(entity: Entity, world: World): Note[] {
  const { enabled, gas } = entity.condenser!;
  if (!enabled) return [bad("Disabled in its window.")];
  if (gas === null) return [bad("No gas in its pipe. Pick one in its window.")];
  if (!world.powered) return [bad("No power.")];
  const name = nameOf(gases[gas].reagent);
  return [entity.solution("tank").available <= 0 ? wait(`Full of ${name}, ready to be pulled.`) : good(`Condensing ${name}.`)];
}

function explainFilter(entity: Entity, world: World): Note[] {
  const { enabled, reagents: chosen } = (entity.filter ?? entity.inline)!;
  const names = list([...chosen].map(nameOf));
  if (entity.inline) {
    if (!enabled) return [bad("Disabled in its window.")];
    if (!chosen.size) return [bad("No reagents chosen, so it takes nothing.")];
    const problem = supplyProblem(entity, "inlet", world);
    return [good(`Takes only ${names}, up to 10u of each.`), ...(problem ? [problem] : [])];
  }
  const way = (name: string) => WAYS[entity.nodes.find((n) => n.name === name)!.dir];
  const notes = [!enabled ? wait("Disabled: everything goes straight through.")
    : chosen.size ? good(`${names} goes out of its side, to the ${way("outletFilter")}. Everything else goes straight on, ${way("outletPassthrough")}.`)
    : wait("No reagents chosen: everything goes straight through.")];
  if (entity.solution("bufferFiltered").available <= 0) notes.push(bad("The filtered side is full. Something has to pull from the side outlet."));
  if (entity.solution("buffer").available <= 0) notes.push(bad("The straight side is full. Something has to pull from the straight outlet."));
  return [...explainLeftovers(entity), ...notes, ...explainInlets(entity, world)];
}

function explainTank(entity: Entity, world: World): Note[] {
  const { solution: name } = (entity.inlet ?? entity.outlet)!;
  const held = entity.solution(name);
  const notes: Note[] = [];
  if (held.available <= 0) {
    notes.push(wait(entity.outlet ? "Full. It takes more once something pulls from its outlets (blue)." : "Full. Empty it with a container."));
  } else if (entity.outlet && entity.inlet && !entity.nodes.some((n) => entity.inlet!.names.includes(n.name) && facing(n, world))) {
    notes.push(held.volume > 0 ? good("Gives what is inside. Nothing refills it.") : stuck("Empty, and nothing refills it."));
  } else if (entity.inlet) notes.push(...explainInlets(entity, world));
  else if (held.volume <= 0) notes.push(stuck("Empty. Pour a container into it."));
  if (entity.maxPerReagent !== undefined) {
    const full = held.contents.filter((q) => q.amount >= entity.maxPerReagent!).map((q) => nameOf(q.id));
    if (full.length) notes.push(wait(`At its limit of ${toFloat(entity.maxPerReagent)}u: ${list(full)}.`));
  }
  return notes;
}

function explainDrain(entity: Entity, world: World): Note[] {
  const held = entity.solution("drainBuffer");
  const notes = [good(`Destroys ${entity.drain!.destroyed}u every second.`)];
  if (entity.drain!.auto) notes.push(good("Soaks up puddles within 2.5 tiles."));
  if (held.available < fromInt(1)) notes.push(bad("Filled to the brim. Use the plunger."));
  return entity.inlet && held.volume <= 0 ? [...notes, ...explainInlets(entity, world)] : notes;
}

/** What keeps the pipes from drawing out of the beaker inside, or what they can take. */
function explainValve(entity: Entity): Note[] {
  const { outlet } = entity;
  if (!outlet?.slot) return [];
  const vessel = entity.slots.get(outlet.slot)!.vessel;
  const piped = entity.nodes.some((n) => outlet.names.includes(n.name) && isJoined(entity, n));
  if (!piped) return [];
  if (!outlet.enabled) return [stuck("Its valve is closed, so the pipes get nothing. Open it in its window.")];
  if (vessel && vessel.kind.solution !== outlet.solution) return [bad(`Pipes can't draw from a ${vessel.kind.name}. Put a beaker in.`)];
  return [good("Its valve is open: the pipes draw from the beaker inside.")];
}

function explainDispenser(entity: Entity, world: World): Note[] {
  const { costs, battery } = entity.dispenser!;
  const notes = [entity.beaker!.vessel ? good("Ready: open it and pick what goes in the beaker.") : wait("No beaker inside. Use one on it.")];
  if (Object.keys(costs).length && !world.powered) notes.push(wait(`No power: its cell lasts for ${Math.floor(world.batteryCharge({ battery }))} more energy and won't charge.`));
  return [...notes, ...explainValve(entity)];
}

function explainMaster(entity: Entity, world: World): Note[] {
  const buffer = entity.solution("buffer");
  const notes = [good(`Its buffer holds ${units(buffer.volume)}u. Nothing reacts in there.`)];
  if (buffer.available <= 0) notes.push(bad("The buffer is full."));
  if (entity.nodes.some((n) => entity.inlet!.names.includes(n.name) && isJoined(entity, n))) notes.push(...explainInlets(entity, world));
  return [...notes, ...explainValve(entity)];
}

function explainMixer(entity: Entity, world: World): Note[] {
  const { ways, end, seconds } = entity.mixer!;
  const vessel = entity.beaker!.vessel;
  if (!world.powered) return [bad("No power.")];
  if (end !== null) return [good("Running.")];
  if (!vessel) return [wait(ways.includes("Centrifuge") ? "Empty. It only takes vials and mini vials." : "Empty. Use a beaker or a vial on it.")];
  if (vessel.solution.volume <= 0) return [wait(`The ${vessel.kind.name} inside is empty.`)];
  const made = mixed(vessel.solution, ways[0]);
  return [made ? good(`Start it: ${seconds} seconds make ${made}.`) : wait("Nothing in there comes apart this way.")];
}

function explainHotplate(entity: Entity, world: World): Note[] {
  const vessel = entity.beaker!.vessel;
  if (!world.powered) return [bad("No power.")];
  if (!vessel) return [wait("Nothing on it. Use a beaker or a vial on it.")];
  if (vessel.solution.volume <= 0) return [wait(`The ${vessel.kind.name} on it is empty.`)];
  return [good(`Heating: ${vessel.solution.temperature.toFixed(1)} K.`), ...chances(vessel.solution).filter((text) => text.startsWith("At ")).map(wait)];
}

function explainGrinder(entity: Entity, world: World): Note[] {
  const { items, program } = entity.grinder!;
  if (program) return [good("Running.")];
  if (!world.powered) return [bad("No power.")];
  if (!entity.beaker!.vessel) return [wait("No beaker inside. Use one on it.")];
  return [items.length ? good(`${items.length} thing${items.length === 1 ? "" : "s"} inside. Grind or juice them in its window.`) : wait("Put something in to grind, in its window.")];
}

function explainReclaimer(entity: Entity, world: World): Note[] {
  const tank = entity.solution("solution");
  if (!world.powered) return [bad("No power.")];
  const notes = [entity.reclaimer!.enabled ? good("Its belt is on. Send things in from its window.") : wait("Its belt is off. Turn it on in its window.")];
  if (tank.available <= 0) notes.push(bad("Full: what comes in now spills on the floor."));
  return notes;
}

export function explain(entity: Entity, world: World): Note[] {
  if (entity.isVessel) {
    const solution = entity.solutions.values().next().value!;
    return solution.volume > 0 ? chances(solution).map(wait) : [wait("Empty. Hold another container and use it here to pour.")];
  }
  if (entity.dispenser) return explainDispenser(entity, world);
  if (entity.master) return explainMaster(entity, world);
  if (entity.mixer) return explainMixer(entity, world);
  if (entity.heater !== undefined) return explainHotplate(entity, world);
  if (entity.grinder) return explainGrinder(entity, world);
  if (entity.reclaimer) return explainReclaimer(entity, world);
  if (!entity.anchored) return [bad("Lying loose: it overlaps another duct on this layer, so it connects to nothing.")];
  if (entity.isDuct) return explainDuct(entity);
  if (entity.reactor) return explainReactor(entity, world);
  if (entity.press) return explainPress(entity, world);
  if (entity.synth) return explainSynthesizer(entity, world);
  if (entity.condenser) return explainCondenser(entity, world);
  if (entity.filter || entity.inline) return explainFilter(entity, world);
  if (entity.drain) return explainDrain(entity, world);
  const notes = explainTank(entity, world);
  return notes.length ? notes : [good("Working.")];
}
