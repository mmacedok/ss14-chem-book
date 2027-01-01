/** Tells what a container's contents could still become: with heat, a spoon, a shaker, a centrifuge or electricity. */
import { reactions, reagents, type Reaction } from "../engine/data.ts";
import { updateChemicals } from "../engine/reactions.ts";
import type { Solution } from "../engine/solution.ts";

const WAYS = [["Stir", "Stirring"], ["Shake", "Shaking"], ["Centrifuge", "A centrifuge"], ["Electrolysis", "An electrolysis unit"]] as const;
const names = (ids: string[]): string => ids.map((id) => reagents[id].name).join(", ").replace(/, ([^,]*)$/, " and $1");
const present = (solution: Solution, { reactants, quantized }: Reaction): boolean =>
  reactants.every(({ id, amount }) => solution.amountOf(id) >= (quantized ? amount : 1));

/** What mixing this way would make of it right now, or null. */
export function mixed(solution: Solution, way: string): string | null {
  const copy = solution.clone();
  const made = new Set<string>();
  updateChemicals(copy, { effect() {}, reacted: (reaction) => { if (reaction.mixer) for (const { id } of reaction.products) made.add(id); } }, [way]);
  return made.size ? names([...made]) : null;
}

export function chances(solution: Solution): string[] {
  if (solution.volume <= 0) return [];
  const found = WAYS.flatMap(([way, doing]) => {
    const made = mixed(solution, way);
    return made ? [`${doing} makes ${made}.`] : [];
  });
  const hot = reactions.filter((r) => !r.mixer && r.products.length && r.minTemp > solution.temperature && present(solution, r)).sort((a, b) => a.minTemp - b.minTemp)[0];
  if (hot) found.push(`At ${hot.minTemp} K it turns into ${names(hot.products.map((p) => p.id))}.`);
  return found;
}
