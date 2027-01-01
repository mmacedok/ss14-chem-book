/** Containers: in the hand, on the floor or inside a machine. */
import { vesselKinds, type VesselKind } from "./data.ts";
import type { Pill } from "./entity.ts";
import { Solution, solutionOf } from "./solution.ts";

export class Vessel {
  readonly kind: VesselKind;
  readonly solution: Solution;
  /** What is in a pill canister or a patch pack */
  readonly pills: Pill[] = [];
  label = "";

  constructor(kind: VesselKind, solution: Solution = solutionOf(kind.units, kind.canReact)) {
    this.kind = kind;
    this.solution = solution;
  }

  save(): object {
    return {
      k: this.kind.id, ...(this.solution.volume > 0 && { s: this.solution.toJSON() }), ...(this.label && { l: this.label }),
      ...(this.pills.length && { p: this.pills.map(({ contents, ...pill }) => ({ ...pill, s: contents.toJSON() })) }),
    };
  }

  static restore(saved: any): Vessel | null {
    const kind = vesselKinds.get(saved?.k);
    if (!kind) return null;
    const vessel = new Vessel(kind);
    if (saved.s) vessel.solution.load(saved.s);
    vessel.label = String(saved.l ?? "").slice(0, 50);
    for (const { patch, type, label, s } of (saved.p ?? []).slice(0, kind.holds)) {
      const contents = new Solution();
      contents.load(s);
      vessel.pills.push({ patch: !!patch, type: Number(type) || 0, label: String(label ?? "").slice(0, 50), contents });
    }
    return vessel;
  }
}

/** A slot of a machine: what the game lets in, and what is in it. */
export interface Slot { takes: { components?: string[]; tags?: string[] }; vessel: Vessel | null }

export const accepts = ({ takes }: Slot, kind: VesselKind): boolean =>
  (takes.components?.includes("FitsInDispenser") && kind.fits) || (takes.tags?.some((tag) => kind.tags.includes(tag)) ?? false);
