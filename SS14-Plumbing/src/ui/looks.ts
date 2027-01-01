/** Which sprites make up a duct or machine, bottom to top. Offsets are in sprite pixels, y down. */
import { entities, vesselKinds, type VesselKind } from "../engine/data.ts";
import type { Entity } from "../engine/entity.ts";
import { linksOf, type Link } from "../engine/links.ts";
import { E, N, parseDir, rotate, S, W } from "../engine/nodes.ts";
import type { Solution } from "../engine/solution.ts";

/** `jitters`: shakes while it works, like the game's grinder */
export interface Layer { sprite: string; dir: number; dx: number; dy: number; color?: string; jitters?: boolean }

const INLET = "#FF5959", OUTLET = "#5999FF", MIXING = "#59E659";
/** Idle sprite, and the one shown while running if there is one. */
const BODIES: Record<string, [string, string?]> = {
  PlumbingTank: ["machine/tank"],
  PlumbingBuffer: ["machine/buffer_tank"],
  PlumbingInput: ["machine/pipe_input"],
  PlumbingOutput: ["machine/pipe_output"],
  PlumbingSink: ["sink/sink_wide"],
  PlumbingReactor: ["machine/reaction_chamber", "machine/reaction_chamber_on"],
  PlumbingSmartDispenser: ["dispenser/dispenser"],
  PlumbingPillPress: ["machine/pill_press_off", "machine/pill_press"],
  PlumbingFilter: ["machine/filter", "machine/filter_working"],
  PlumbingFilterFlipped: ["machine/filterF", "machine/filterF_working"],
  PlumbingInlineFilter: ["machine/filter_inline", "machine/filter_inline_working"],
  PlumbingSynthesizer: ["machine/synthesizer"],
  PlumbingDisposal: ["machine/disposal", "machine/disposal_working"],
  PlumbingDrain: ["drain/icon"],
  BaseGasCondenser: ["condenser/off", "condenser/on"],
  ChemDispenser: ["chem/industrial-off"],
  BoozeDispenser: ["drinks/booze"],
  SodaDispenser: ["drinks/soda"],
  CoffeeDispenser: ["drinks/coffee_machine"],
  ChemMaster: ["master/mixer_empty"],
  ChemMaster1k: ["master/mixer1k_empty"],
  KitchenReagentGrinder: ["grinder/grinder_empty"],
  ReagentGrinderIndustrial: ["grinder/grinder-b0", "grinder/grinder-b1"],
  ChemistryHotplate: ["hotplate/icon"],
  MachineCentrifuge: ["centrifuge/base", "centrifuge/base-spinning"],
  MachineElectrolysisUnit: ["electrolysis/base"],
};
/** Lights and screens that are on while there is power, and while it runs if that looks different */
const LIGHTS: Record<string, [string, string?]> = {
  PlumbingSmartDispenser: ["dispenser/dispenser-unshaded"],
  ChemDispenser: ["chem/industrial-working"],
  ChemMaster: ["master/mixer_screens"],
  ChemMaster1k: ["master/mixer1k_screens"],
  MachineCentrifuge: ["centrifuge/unshaded"],
  MachineElectrolysisUnit: ["electrolysis/unshaded", "electrolysis/spinning"],
};
/** The three drink dispensers are drawn higher than a tile. gen/assets.py keeps the part with the art, which starts here. */
const RAISED: Record<string, number> = { BoozeDispenser: -6, SodaDispenser: -6, CoffeeDispenser: -6 };
/** The folder of each container's pictures in the sheet */
const VESSELS: Record<string, string> = {
  ChemistryEmptyVialSmall: "vialmini", ChemistryEmptyVial: "vial", Beaker: "beaker", LargeBeaker: "beakerlarge", Jug: "jug", BluespaceBeaker: "bluespace",
  DrinkShaker: "shaker", ChemistryEmptyBottle01: "bottle", PillCanister: "canister", PatchPack: "patches",
};

/** A container filled up to its level, like the game draws it. */
export function vesselLayers(kind: VesselKind, solution: Solution): { name: string; color?: string }[] {
  const layers: { name: string; color?: string }[] = [{ name: `${VESSELS[kind.id]}/${kind.empty}` }];
  if (kind.levels && solution.volume > 0) {
    const level = solution.available <= 0 ? kind.levels : Math.ceil((solution.volume / solution.maxVolume) * (kind.levels - 1));
    layers.push({ name: `${VESSELS[kind.id]}/${kind.fill}${level}`, color: solution.color() });
  }
  return layers;
}
const DEPTHS: Record<string, number> = {
  ThinPipe: -15, ThinPipeAlt1: -16, ThinPipeAlt2: -17, FloorObjects: -11, SmallObjects: 1, LargeObjects: 3, Items: 4, Doors: 8,
};
export const DUCT_DEPTH = -15, PUDDLE_DEPTH = -10;
const OUTWARD: Record<number, [number, number]> = { [N]: [0, -3], [S]: [0, 3], [E]: [3, 0], [W]: [-3, 0] };

export const depthOf = (proto: string): number => DEPTHS[entities[proto].comps.Sprite?.drawdepth] ?? 0;
const facing = (proto: string, turns: number): number => (entities[proto].comps.Transform?.noRot ? S : rotate(S, turns));

function duct(proto: string): string | null {
  const [, shape, layer = "0"] = /^PlumbingDuct([A-Z][A-Za-z]*?)(?:Alt(\d))?$/.exec(proto) ?? [];
  if (!shape) return null;
  return shape === "Manifold" ? "manifold/duct_manifold" : `duct${layer}/duct${shape}`;
}

/** The sprite without its connectors: what the RPLD previews. */
export function bodyOf(proto: string, turns: number, running = false): Layer {
  const sprite = duct(proto) ?? BODIES[proto][running ? 1 : 0] ?? BODIES[proto][0];
  return { sprite, dir: facing(proto, turns), dx: 0, dy: RAISED[proto] ?? 0 };
}

/** Secondary connections sit 4 pixels right or up, tertiary ones left or down. */
function sideways(dir: number, layer: number): [number, number] {
  const shift = layer === 1 ? 4 : layer === 2 ? -4 : 0;
  return dir === N || dir === S ? [shift, 0] : [0, -shift];
}

/** The coloured stubs around a machine, joined to whatever `links` says. */
export function connectorsOf(proto: string, turns: number, links: Link[]): Layer[] {
  const { nodes, comps: { PlumbingInlet: inlet, PlumbingOutlet: outlet, PlumbingManifold: manifold } } = entities[proto];
  if (manifold || duct(proto)) return [];
  const layers: Layer[] = [];
  for (const side of [E, W, S, N]) {
    const node = nodes.find((n) => parseDir(n.dir) === side);
    if (!node) continue;
    const dir = rotate(side, turns);
    const color = node.name.startsWith("mixingInlet") ? MIXING
      : inlet && (inlet.inletNames ?? ["inlet"]).includes(node.name) ? INLET
      : outlet && (outlet.outletNames ?? ["outlet"]).includes(node.name) ? OUTLET : undefined;
    const link = links.find((l) => l.dir === dir);
    const [dx, dy] = link ? sideways(dir, link.layer) : OUTWARD[dir];
    layers.push({ sprite: link ? "machine/ductConnector_connected" : "machine/ductConnector", dir, dx, dy, color });
  }
  return layers;
}

export function layersOf(entity: Entity, powered: boolean): Layer[] {
  const { proto, turns } = entity;
  const vessel = (kind: VesselKind, solution: Solution, dy = 0): Layer[] =>
    vesselLayers(kind, solution).map(({ name, color }) => ({ sprite: name, color, dir: S, dx: 0, dy }));
  if (entity.isVessel) return vessel(vesselKinds.get(proto)!, entity.solutions.values().next().value!);
  const body = bodyOf(proto, turns, entity.reclaimer ? entity.reclaimer.enabled && powered : entity.running);
  const links = entity.anchored ? linksOf(entity) : [];
  if (entity.manifold) {
    return [...links.map(({ dir, layer }) => {
      const [dx, dy] = sideways(dir, layer);
      return { sprite: "machine/ductConnector_connected", dir, dx, dy };
    }), body];
  }
  if (entity.isDuct) return [body, ...links.map(({ dir, layer }) => ({ sprite: `duct${layer}/ductConnector`, dir, dx: 0, dy: 0 }))];
  const layers = [...connectorsOf(proto, turns, links), body];
  if (proto === "PlumbingSynthesizer" && entity.running) layers.push({ ...body, sprite: "machine/synthesizer_overlay" });
  const light = LIGHTS[proto];
  if (light && powered) layers.push({ ...body, sprite: (entity.running && light[1]) || light[0] });
  const inside = entity.beaker?.vessel;
  if (entity.grinder) {
    if (inside) body.sprite = "grinder/grinder_beaker_attached";
    body.jitters = entity.running;
  }
  if (entity.heater !== undefined) {
    if (entity.running) layers.push({ ...body, sprite: "hotplate/on" });
    if (inside) layers.push(...vessel(inside.kind, inside.solution, -9));
  }
  if (entity.condenser) {
    const tank = entity.solution("tank");
    layers.push({ ...body, sprite: "condenser/pipe" });
    if (tank.volume > 0) {
      const level = Math.max(1, Math.round((tank.volume / tank.maxVolume) * 7));
      layers.push({ ...body, sprite: `condenser/fill-${level}`, color: tank.color() });
    }
    layers.push({ ...body, sprite: "condenser/trans" });
  }
  if (proto === "PlumbingDrain" && entity.solution("drainBuffer").volume > 0) {
    layers.push({ ...body, sprite: "drain/fill-1", color: entity.solution("drainBuffer").color() });
  }
  return layers;
}
