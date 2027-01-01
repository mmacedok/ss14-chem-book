/** Replays the recorded layouts with the machine order the real server drew, and reports the first difference. */
import { linksOf } from "../../src/engine/links.ts";
import { E, N, S, W } from "../../src/engine/nodes.ts";
import type { Entity } from "../../src/engine/entity.ts";
import type { Puddle } from "../../src/engine/puddles.ts";
import { TICK, World, type Shuffled } from "../../src/engine/world.ts";
import { FLOOR, pourOut, type Scenario } from "./scenarios.ts";

/** An order the server drew by chance, as tiles */
interface Draw { kind: Shuffled; tiles: [number, number][] }

export interface Recorded {
  /** When each drain first runs, in .NET ticks */
  drains: number[];
  /** Seconds until puddles first spread */
  untilPulse: number;
  steps: { tick: number; order: number[]; state: string[]; puddles?: string[]; draws?: Draw[] }[];
  links: string[];
}

class Replay extends World {
  order: Entity[] = [];
  draws: Draw[] = [];
  override shuffle<T extends { x: number; y: number }>(items: T[], what: Shuffled): void {
    if (!items.length) return;
    const wanted = what === "machines" ? this.order as unknown as T[] : this.drawn(items, what);
    if (items.length !== wanted.length || wanted.some((e) => !items.includes(e))) {
      throw new Error(`different ${what} at tick ${this.time / TICK + 1}: ${where(items)} instead of ${where(wanted)}`);
    }
    items.splice(0, items.length, ...wanted);
  }

  private drawn<T extends { x: number; y: number }>(items: T[], what: Shuffled): T[] {
    const index = this.draws.findIndex((d) => d.kind === what);
    if (index < 0) return [];
    return this.draws.splice(index, 1)[0].tiles.map(([x, y]) => items.find((e) => e.x === x && e.y === y) ?? ({ x, y } as T));
  }
}
const where = (items: { x: number; y: number }[]): string => items.map(({ x, y }) => `${x},${y}`).join(" ") || "none";

/** Everything about a piece that the comparison looks at. */
export function stateOf(entity: Entity): string {
  const held = [...entity.solutions].map(([name, s]) =>
    `${name} ${s.volume ? s.temperature : 0} ${s.contents.map((q) => `${q.id}=${q.amount}`).join(",")}`);
  return [entity.running ? "running" : "idle", ...held].join("; ");
}

const SIDES: Record<number, string> = { [N]: "N", [S]: "S", [E]: "E", [W]: "W" };
export const linkText = (entity: Entity): string =>
  linksOf(entity).map(({ dir, layer }) => SIDES[dir] + layer).sort().join(" ");

const puddleState = ({ x, y, solution }: Puddle): string =>
  `${x},${y} ${solution.temperature} ${solution.contents.map((q) => `${q.id}=${q.amount}`).join(",")}`;

export function compare({ entities, powered, spills = [] }: Scenario, recorded: Recorded): string | null {
  const world = new Replay(FLOOR);
  for (const saved of entities) world.restore(saved); // all in one tick, the way the recorder spawned them
  world.setPowered(powered);
  world.puddles.untilPulse = Math.fround(recorded.untilPulse);
  const pieces = [...world.entities.values()];
  for (const [i, piece] of pieces.entries()) {
    // The recorder gave power ten ticks to settle.
    piece.nextUpdate = 10 * TICK;
    if (piece.drain) piece.drain.next = recorded.drains[i];
  }
  let tick = 0;
  const advance = (order: number[], draws: Draw[]): void => {
    tick++;
    for (const spill of spills) if (spill.tick === tick) pourOut(world, spill);
    world.order = order.map((i) => pieces[i]);
    world.draws = draws.filter((d) => d.tiles.length);
    world.tick();
  };
  for (const step of recorded.steps) {
    while (tick < step.tick - 1) advance([], []);
    advance(step.order, step.draws ?? []);
    if (step.puddles) {
      const mine = world.puddles.list.map(puddleState).sort();
      const odd = mine.find((p, i) => p !== step.puddles![i]) ?? step.puddles.find((p, i) => p !== mine[i]);
      if (odd) return `tick ${tick}, puddles\n  game: ${step.puddles.join(" | ")}\n  here: ${mine.join(" | ")}`;
    }
    for (const [i, piece] of pieces.entries()) {
      const mine = stateOf(piece);
      if (mine !== step.state[i]) return `tick ${tick}, ${piece.proto} #${i}\n  game: ${step.state[i]}\n  here: ${mine}`;
    }
  }
  for (const [i, piece] of pieces.entries()) {
    if (linkText(piece) !== recorded.links[i]) {
      return `${piece.proto} #${i} is joined on ${linkText(piece) || "no side"}, in the game on ${recorded.links[i] || "no side"}`;
    }
  }
  return null;
}
