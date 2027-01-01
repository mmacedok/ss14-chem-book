/** The Rapid Plumbing Device: the same checks and side effects as RCDSystem. */
import { entities, loc, maxCharges, recipes, type Recipe } from "./data.ts";
import { Entity } from "./entity.ts";
import { parseDir, parseLayer, rotate } from "./nodes.ts";
import type { World } from "./world.ts";

export const MODES = ["primary", "secondary", "tertiary", "free"] as const;
export type Mode = (typeof MODES)[number];
export const LAYER_NAMES = ["Primary", "Secondary", "Tertiary"];
/** Half of the client's mouse deadzone: closer to the centre than this, free mode picks the middle layer. */
const FREE_DEADZONE = 0.125;

export type Outcome = { ok: true; delay: number; run: () => Entity | null } | { ok: false; message: string };

export class Rpld {
  recipe: Recipe = recipes[0];
  /** The game hands it out in free mode: where you point inside the tile picks the layer. */
  mode: Mode = "free";
  /** Direction the ghost faces, in quarter turns */
  turns = 0;
  mirrored = false;
  charges = maxCharges;
  unlimited = false;

  switchMode(): void {
    this.mode = MODES[(MODES.indexOf(this.mode) + 1) % MODES.length];
  }

  /** Middle click with Ctrl: only recipes with a mirrored version flip. */
  flip(): boolean {
    if (!this.recipe.mirrorPrototype) return false;
    this.mirrored = !this.mirrored;
    return true;
  }

  /** `dx`, `dy` is the pointer's distance from the tile's centre, north up. */
  layerFor(dx: number, dy: number): number {
    if (!this.recipe.hasLayers) return 0;
    if (this.mode !== "free") return MODES.indexOf(this.mode);
    if (Math.hypot(dx, dy) <= FREE_DEADZONE) return 0;
    // Pointing north or east of the centre is the second layer, south or west the third.
    const quarter = Math.round(Math.atan2(dy, dx) / (Math.PI / 2));
    return quarter === 0 || quarter === 1 ? 1 : 2;
  }

  /** The prototype that would be placed on a layer. */
  protoFor(layer: number): string {
    const base = (this.mirrored && this.recipe.mirrorPrototype) || this.recipe.prototype;
    if (!this.recipe.hasLayers) return base;
    return entities[base].comps.AtmosPipeLayers?.alternativePrototypes?.[LAYER_NAMES[layer]] ?? base;
  }

  private pay(cost: number): void {
    if (!this.unlimited) this.charges = Math.max(0, this.charges - cost);
  }

  private chargeProblem(): string | null {
    if (this.unlimited) return null;
    if (this.charges === 0) return loc("rcd-component-no-ammo-message", { device: "RPLD" });
    if ((this.recipe.cost ?? 1) > this.charges) return loc("rcd-component-insufficient-ammo-message", { device: "RPLD" });
    return null;
  }

  /** What a click on a tile would do. Nothing changes until `run`. */
  use(world: World, x: number, y: number, layer: number, target: Entity | null): Outcome {
    const problem = this.chargeProblem();
    if (problem) return { ok: false, message: problem };
    if (this.recipe.mode === "Deconstruct") {
      const decon = target?.def.comps.RCDDeconstructable;
      if (!target || !decon?.rpld) {
        return { ok: false, message: loc("rcd-component-deconstruct-target-not-on-whitelist-message") };
      }
      return {
        ok: true,
        delay: decon.delay,
        run: () => {
          world.remove(target);
          this.pay(decon.cost);
          return null;
        },
      };
    }
    if (!this.recipe.hasLayers && world.allAt(x, y).some((e) => e.proto === this.recipe.prototype)) {
      return { ok: false, message: loc("rcd-component-cannot-build-identical-entity") };
    }
    const connects = (proto: string) => entities[proto].comps.PlumbingConnectorAppearance !== undefined;
    const isMachine = !this.recipe.prototype.startsWith("PlumbingDuct"); // the ones with a collisionMask
    if ((connects(this.recipe.prototype) && world.at(x, y).some((e) => connects(e.proto))) || (isMachine && world.site?.isOccupied(x, y))) {
      return { ok: false, message: loc("rcd-component-cannot-build-on-occupied-tile-message") };
    }
    const { turns, recipe } = this;
    const proto = this.protoFor(layer);
    return {
      ok: true,
      delay: 0,
      run: () => {
        // Anything on the same layer sharing a direction is deleted, machines included, one per connection.
        for (const node of entities[proto].nodes) {
          const conflict = this.conflict(world, x, y, layer, rotate(parseDir(node.dir), turns));
          if (conflict) world.remove(conflict);
        }
        const placed = recipe.hasLayers ? !this.overlaps(world, proto, x, y, layer, turns) : true;
        this.pay(recipe.cost ?? 1);
        return world.spawn(proto, x, y, turns, undefined, placed);
      },
    };
  }

  /** What placing here would delete, to warn before it happens. */
  replaces(world: World, x: number, y: number, layer: number): Entity[] {
    if (this.recipe.mode === "Deconstruct") return [];
    const found = entities[this.protoFor(layer)].nodes.map((node) =>
      this.conflict(world, x, y, layer, rotate(parseDir(node.dir), this.turns)));
    return [...new Set(found.filter((e) => e !== undefined))];
  }

  private conflict(world: World, x: number, y: number, layer: number, dir: number): Entity | undefined {
    return world.at(x, y).find((e) => e.nodes.some((n) => n.layer === layer && (n.dir & dir) !== 0));
  }

  private overlaps(world: World, proto: string, x: number, y: number, layer: number, turns: number): boolean {
    const own = entities[proto].comps.PlumbingManifold;
    return entities[proto].nodes.some((node) =>
      this.conflict(world, x, y, own ? parseLayer(node.layer) : layer, rotate(parseDir(node.dir), turns)) !== undefined);
  }
}
