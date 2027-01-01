import { reagents } from "./data.ts";
import { div, fromDouble, fromInt, mul, type Cents } from "./fixed.ts";
import { addWhole, updateChemicals } from "./reactions.ts";
import { Solution } from "./solution.ts";
import { SECOND, TICK, type World } from "./world.ts";

const f32 = Math.fround;
const PUDDLE_LIMIT = fromInt(7680);
/** A puddle runs over to the tiles around it above this. */
export const OVERFLOW = fromInt(50);
/** Tiles that liquid can move to in one go, over the whole floor. */
const SPREADS_PER_PULSE = 16;
const SIDES = [[0, 1], [0, -1], [1, 0], [-1, 0]] as const;

export interface Puddle {
  x: number;
  y: number;
  solution: Solution;
  /** Waiting for its turn to spread */
  active: boolean;
  /** When it next dries a bit, null when nothing in it dries */
  dries: number | null;
  /** Emptied: it leaves at the end of the tick, with whatever still lands in it */
  gone: boolean;
}

const speedOf = (id: string): Cents => fromDouble(reagents[id].dries ?? 0);
const driesFully = (solution: Solution): boolean => solution.contents.every((q) => speedOf(q.id) > 0);

/** What .NET does to lists this short. With three items it can swap equal ones, and that decides who fills up first. */
function sortByVolume(puddles: Puddle[]): void {
  const order = (i: number, j: number) => {
    if (puddles[i].solution.volume > puddles[j].solution.volume) [puddles[i], puddles[j]] = [puddles[j], puddles[i]];
  };
  if (puddles.length === 3) {
    order(0, 1);
    order(0, 2);
    order(1, 2);
  } else puddles.sort((a, b) => a.solution.volume - b.solution.volume);
}

/** PuddleSystem and SpreaderSystem: liquid on the floor. */
export class Puddles {
  readonly list: Puddle[] = [];
  /** Seconds until puddles spread again */
  untilPulse = 1;
  private readonly world: World;

  constructor(world: World) {
    this.world = world;
  }

  at(x: number, y: number): Puddle | undefined {
    return this.list.find((p) => p.x === x && p.y === y);
  }

  /** Pours a solution on the floor, using it up. Some reagents settle first, on their own. */
  spill(x: number, y: number, solution: Solution): void {
    if (solution.volume <= 0 || !this.world.isOpen(x, y)) return;
    for (let i = solution.contents.length - 1; i >= 0; i--) {
      const { id, amount } = solution.contents[i];
      const { settles } = reagents[id];
      if (settles !== "always" && !(settles === "joins" && this.at(x, y))) continue;
      const alone = new Solution();
      alone.add(id, amount);
      this.land(x, y, alone);
      solution.remove(id, amount);
    }
    if (solution.volume > 0) this.land(x, y, solution);
  }

  private land(x: number, y: number, solution: Solution): void {
    let puddle = this.at(x, y);
    if (!puddle) {
      puddle = { x, y, solution: new Solution(PUDDLE_LIMIT), active: true, dries: null, gone: false };
      this.list.push(puddle);
    }
    const { available } = puddle.solution;
    puddle.solution.addSolution(solution.volume > available ? solution.split(available) : solution);
    puddle.active = true;
    this.changed(puddle);
  }

  /** Lets a puddle react after its contents changed, and starts or stops its drying. */
  changed(puddle: Puddle): void {
    updateChemicals(puddle.solution, this.world.watch(puddle));
    this.trackDrying(puddle);
  }

  private trackDrying(puddle: Puddle): void {
    if (puddle.solution.volume <= 0) return;
    if (!puddle.solution.contents.some((q) => speedOf(q.id) > 0)) puddle.dries = null;
    else puddle.dries ??= this.world.time + SECOND;
  }

  remove(puddle: Puddle): void {
    const index = this.list.indexOf(puddle);
    if (index < 0) return;
    this.list.splice(index, 1);
    for (const [dx, dy] of SIDES) {
      const neighbour = this.at(puddle.x + dx, puddle.y + dy);
      if (neighbour) neighbour.active = true;
    }
  }

  /** Mops the whole floor. */
  clear(): void {
    this.list.length = 0;
  }

  /** Once a second, the puddles that are too full run over, in random order. */
  updateSpreading(): void {
    this.untilPulse = f32(this.untilPulse - f32(TICK / SECOND));
    if (this.untilPulse > 0) return;
    this.untilPulse = f32(this.untilPulse + 1);
    const spreaders = this.list.filter((p) => p.active);
    this.world.shuffle(spreaders, "spreaders");
    let budget = SPREADS_PER_PULSE;
    for (const puddle of spreaders) {
      if (budget < 1) break;
      budget = this.spread(puddle, budget);
    }
  }

  /** Returns what is left of the budget. */
  private spread(puddle: Puddle, budget: number): number {
    const over = puddle.solution.split(puddle.solution.volume - OVERFLOW);
    this.changed(puddle);
    if (over.volume <= 0) {
      puddle.active = false;
      return budget;
    }

    const free: { x: number; y: number }[] = [];
    const neighbours: Puddle[] = [];
    for (const [dx, dy] of SIDES) {
      const [x, y] = [puddle.x + dx, puddle.y + dy];
      if (!this.world.isOpen(x, y)) continue;
      const neighbour = this.at(x, y);
      if (neighbour) neighbours.push(neighbour);
      else free.push({ x, y });
    }

    if (free.length > 0) {
      this.world.shuffle(free, "tiles");
      const share = div(over.volume, fromInt(free.length));
      for (const { x, y } of free) {
        this.spill(x, y, over.split(share));
        if (--budget <= 0) break;
      }
      // Whatever the shares didn't cover is lost, in the game too.
      puddle.active = false;
      return budget;
    }

    const pour = (neighbour: Puddle, amount: Cents): boolean => {
      const part = over.split(amount);
      if (!addWhole(neighbour.solution, part, this.world.watch(neighbour))) return false;
      this.trackDrying(neighbour);
      neighbour.active = true;
      budget--;
      return true;
    };
    /** Puddles that will dry up on their own are left alone. */
    const lowestFirst = (): Puddle[] => {
      const found = neighbours.filter((p) => !driesFully(p.solution));
      sortByVolume(found);
      return found;
    };

    for (const neighbour of lowestFirst()) {
      const { volume } = neighbour.solution;
      const room = OVERFLOW - volume;
      if (volume >= over.volume + OVERFLOW || room <= 0 || volume + room >= over.volume + OVERFLOW) continue;
      if (pour(neighbour, room) && budget <= 0) break;
    }
    if (neighbours.length > 0 && over.volume <= 0) {
      puddle.active = false;
      return budget;
    }

    if (over.volume > 0 && budget > 0) {
      const levels = lowestFirst();
      const around = levels.reduce((sum, p) => sum + p.solution.volume, 0);
      for (const neighbour of levels) {
        const { volume } = neighbour.solution;
        const own = over.volume + OVERFLOW;
        const level = div(around + own, fromInt(neighbours.length + 1));
        if (volume >= own || level > own || level < volume) continue;
        if (pour(neighbour, level - volume) && budget <= 0) break;
      }
    }

    if (addWhole(puddle.solution, over, this.world.watch(puddle))) this.trackDrying(puddle);
    return budget;
  }

  /** Empty puddles go away, and once a second each of the others dries a little. */
  updateDrying(): void {
    for (const puddle of this.list.filter((p) => p.solution.volume <= 0)) this.remove(puddle);
    for (const puddle of this.list) {
      if (puddle.dries === null || puddle.dries > this.world.time) continue;
      puddle.dries += SECOND;
      const { solution } = puddle;
      const drying = solution.contents.map((q) => q.id).filter((id) => speedOf(id) > 0);
      const speed = div(drying.reduce((sum, id) => sum + speedOf(id), 0), fromInt(drying.length));
      const before = solution.volume;
      for (const id of drying) solution.remove(id, mul(speed, div(solution.amountOf(id), before)));
      if (solution.volume <= 0) puddle.gone = true;
      this.changed(puddle);
    }
  }

  removeGone(): void {
    for (const puddle of this.list.filter((p) => p.gone)) this.remove(puddle);
  }
}
