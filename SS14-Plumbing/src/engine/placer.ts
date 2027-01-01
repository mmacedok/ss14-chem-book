/** Puts down the machines that the RPLD doesn't make. In a round you build them from a frame and a board; here they stand at once, at no charge. */
import { entities, loc, machines, type Machine } from "./data.ts";
import type { Entity } from "./entity.ts";
import type { Outcome } from "./rpld.ts";
import type { World } from "./world.ts";

export class Placer {
  machine: Machine = machines[0];
  /** Takes machines away instead */
  removing = false;
  /** Quarter turns, counterclockwise */
  turns = 0;

  /** Machines that stand on a table always face you. */
  get canTurn(): boolean {
    return !this.removing && !entities[this.machine.id].comps.Transform?.noRot;
  }

  /** What a click on a tile would do. Nothing changes until `run`. */
  use(world: World, x: number, y: number, target: Entity | null): Outcome {
    const no = (message: string): Outcome => ({ ok: false, message });
    if (this.removing) {
      if (!target) return no("Nothing to take away here.");
      if (target.def.comps.RCDDeconstructable?.rpld) return no("The RPLD made this one, so the RPLD takes it away.");
      return { ok: true, delay: 0, run: () => { world.remove(target); return null; } };
    }
    if (world.site?.isOccupied(x, y) || world.at(x, y).some((e) => e.isMachine)) return no(loc("rcd-component-cannot-build-on-occupied-tile-message"));
    const { machine, turns } = this;
    return { ok: true, delay: 0, run: () => world.spawn(machine.id, x, y, turns) };
  }
}
