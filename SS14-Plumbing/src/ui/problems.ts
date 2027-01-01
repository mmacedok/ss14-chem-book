/** Goes over a whole build and lists what is wrong or went differently than one would expect. */
import { loc, reagents } from "../engine/data.ts";
import type { Entity } from "../engine/entity.ts";
import { E, N, offset, opposite, S, W, type PlumbingNode } from "../engine/nodes.ts";
import { SECOND, type World } from "../engine/world.ts";
import { units } from "./dom.ts";
import { explain, labelsOf } from "./explain.ts";
import type { Flow } from "./flow.ts";

export interface Problem { x: number; y: number; kind: "bad" | "wait"; title: string; text: string }

/** A machine that did nothing for this long is stuck, not just waiting its turn. */
const PATIENCE = 8;
const LAYERS = ["primary", "secondary", "tertiary"];
const layerName = (layer: number): string => loc(`rcd-rpd-mode-${LAYERS[layer]}`);
const joins = (node: PlumbingNode, dx: number, dy: number): boolean =>
  [...node.reachable].some(({ owner }) => owner.x === node.owner.x + dx && owner.y === node.owner.y + dy);

/** Two duct ends that meet, but on different layers. */
function missedJoints(world: World): Problem[] {
  const found: Problem[] = [];
  for (const duct of world.entities.values()) {
    if (!duct.isDuct || duct.manifold || !duct.anchored) continue;
    for (const node of duct.nodes) {
      for (const dir of [N, E]) {
        const [dx, dy] = offset(dir);
        if (!(node.dir & dir) || joins(node, dx, dy)) continue;
        const other = world.at(duct.x + dx, duct.y + dy).filter((e) => e.isDuct && !e.manifold).flatMap((e) => e.nodes)
          .find((n) => n.dir & opposite(dir) && n.layer !== node.layer && !joins(n, -dx, -dy));
        if (!other) continue;
        found.push({
          x: duct.x, y: duct.y, kind: "bad", title: "Ducts that don't join",
          text: `This duct is ${layerName(node.layer)} and the next one is ${layerName(other.layer)}. Ducts only join on the same layer.`,
        });
      }
    }
  }
  return found;
}

/** Reactors and inline filters take only what they are set to. A chemical that none of them asks for stays put. */
function unasked(entity: Entity, nodes: PlumbingNode[]): string | null {
  const left = new Set<string>();
  for (const node of nodes) {
    const takers = (node.net?.nodes ?? []).filter(({ owner, name }) => owner !== entity && !owner.isDuct && !(owner as Entity).outlet?.names.includes(name))
      .map(({ owner }) => owner as Entity);
    const asks = ({ reactor, inline }: Entity, id: string) => (reactor ? reactor.targets.has(id) : inline ? inline.reagents.has(id) : true);
    for (const { id } of entity.outletSolution(node.name).contents) {
      if (takers.length && entity.allowsPull(node.name, id) && !takers.some((t) => asks(t, id))) left.add(reagents[id].name);
    }
  }
  return left.size ? `Nothing on its line asks for ${[...left].join(" or ")}, so it stays there. Check the recipe, or the chemical this gives.` : null;
}

/** Outlets with something to give and nobody to take it. */
function unwanted(entity: Entity): string | null {
  if (!entity.outlet?.enabled || !entity.outlet.names.some((name) => {
    const { contents } = entity.outletSolution(name);
    return contents.some((q) => entity.allowsPull(name, q.id));
  })) return null;
  const nodes = entity.nodes.filter((n) => entity.outlet!.names.includes(n.name));
  const wanted = (node: PlumbingNode) => node.net?.nodes.some(({ owner, name }) =>
    owner !== entity && !owner.isDuct && !(owner as Entity).outlet?.names.includes(name));
  if (nodes.some(wanted)) return unasked(entity, nodes);
  const joined = nodes.find((n) => [N, S, E, W].some((dir) => n.dir & dir && joins(n, ...offset(dir))));
  if (!joined) return "It has something to give, but its blue side isn't connected to anything.";
  const givers = joined.net!.nodes.some(({ owner }) => owner !== entity && !owner.isDuct);
  return givers ? "Its blue side only reaches other blue sides. Blue gives and red takes, so it needs a red side." : "The duct on its blue side doesn't reach any machine's red side.";
}

export function findProblems(world: World, flow: Flow): Problem[] {
  const labels = labelsOf(world);
  for (const entity of labels.keys()) if (entity.isVessel) labels.delete(entity); // a beaker on the floor is never in the way
  const found = missedJoints(world);
  const now = world.time / SECOND;
  for (const [entity, title] of [...labels].concat([...world.entities.values()].filter((e) => !e.anchored).map((e) => [e, e.def.name]))) {
    const add = (kind: Problem["kind"], text: string) => found.push({ x: entity.x, y: entity.y, kind, title, text });
    const idle = now - Math.max(flow.since, (flow.lastBusy.get(entity) ?? 0) / SECOND) > PATIENCE;
    for (const note of explain(entity, world)) if (note.kind === "bad" || (note.stuck && idle)) add(note.kind as Problem["kind"], note.text);
    const nobody = unwanted(entity);
    if (nobody) add("wait", nobody);
    const mixed = flow.impurities.get(entity);
    if (mixed && !entity.press!.mixing) add("bad", `It pressed ${[...mixed].map((id) => reagents[id].name).join(" and ")} together. Only the chemical you want should reach it: use a filter or a separate line.`);
    for (const [id, takers] of flow.taken.get(entity) ?? []) {
      // Reactors and inline filters only take what they were set to, so sharing among them is how the big sets work.
      if (takers.size < 2 || [...takers.keys()].every((e) => e.reactor || e.inline)) continue;
      const shares = [...takers].filter(([e]) => world.entities.has(e.id)).map(([e, amount]) => `${units(amount)}u to the ${labels.get(e)}`);
      if (shares.length > 1) add("wait", `Its ${reagents[id].name} was shared: ${shares.join(", ")}. Whatever is on the same ducts takes from the same machine.`);
    }
  }
  return found.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "bad" ? -1 : 1));
}
