import { reagents } from "./data.ts";
import { fromDouble, mulDiv, toFloat, type Cents } from "./fixed.ts";

const f32 = Math.fround;
export const ROOM_TEMPERATURE = f32(293.15);
const HEAT_CAPACITY_UPDATE_INTERVAL = 15;

export interface Quantity { id: string; amount: Cents }

/** Solution.cs. The order of `contents` matters: it decides who gets the rounding leftovers. */
export class Solution {
  contents: Quantity[] = [];
  volume: Cents = 0;
  maxVolume: Cents;
  canReact: boolean;
  temperature = ROOM_TEMPERATURE;
  private heatCapacity = 0;
  private heatDirty = true;
  private heatUpdates = 0;

  constructor(maxVolume: Cents = 0, canReact = true) {
    this.maxVolume = maxVolume;
    this.canReact = canReact;
  }

  get available(): Cents {
    return this.maxVolume - this.volume;
  }

  clone(): Solution {
    const copy = new Solution(this.maxVolume, this.canReact);
    copy.contents = this.contents.map((q) => ({ ...q }));
    copy.volume = this.volume;
    copy.temperature = this.temperature;
    copy.heatCapacity = this.heatCapacity;
    copy.heatDirty = this.heatDirty;
    copy.heatUpdates = this.heatUpdates;
    return copy;
  }

  amountOf(id: string): Cents {
    return this.contents.find((q) => q.id === id)?.amount ?? 0;
  }

  getHeatCapacity(): number {
    if (this.heatDirty) {
      this.heatDirty = false;
      this.heatUpdates = 0;
      this.heatCapacity = 0;
      for (const { id, amount } of this.contents) {
        this.heatCapacity = f32(this.heatCapacity + f32(toFloat(amount) * f32(reagents[id].heat)));
      }
    }
    return this.heatCapacity;
  }

  add(id: string, amount: Cents): void {
    if (amount <= 0) return;
    this.volume += amount;
    this.heatDirty = true;
    const existing = this.contents.find((q) => q.id === id);
    if (existing) existing.amount += amount;
    else this.contents.push({ id, amount });
  }

  /** `ordered` keeps the others in their places. Otherwise the last one fills the gap, like the game does. */
  remove(id: string, amount: Cents, ordered = false): Cents {
    if (amount <= 0) return 0;
    const index = this.contents.findIndex((q) => q.id === id);
    if (index < 0) return 0;
    const entry = this.contents[index];
    const removed = Math.min(amount, entry.amount);
    this.heatDirty = true;
    this.volume -= removed;
    if (removed < entry.amount) entry.amount -= removed;
    else if (ordered) this.contents.splice(index, 1);
    else this.removeSwap(index);
    return removed;
  }

  clear(): void {
    this.contents = [];
    this.volume = 0;
    this.heatDirty = false;
    this.heatCapacity = 0;
  }

  /** Takes a share of everything. The result comes out in reverse order, and the first reagent absorbs the rounding. */
  split(toTake: Cents): Solution {
    if (toTake <= 0) return new Solution();
    if (toTake >= this.volume) {
      const all = this.clone();
      this.clear();
      return all;
    }
    const taken = new Solution();
    taken.temperature = this.temperature;
    let effective = this.volume;
    let remaining = toTake;
    for (let i = this.contents.length - 1; i >= 0; i--) {
      const entry = this.contents[i];
      const whole = entry.amount;
      const share = mulDiv(remaining, whole, effective);
      effective -= whole;
      if (share <= 0) continue;
      if (whole - share > 0) entry.amount = whole - share;
      else this.removeSwap(i);
      taken.contents.push({ id: entry.id, amount: share });
      taken.volume += share;
      this.volume -= share;
      remaining -= share;
    }
    this.heatDirty = true;
    return taken;
  }

  addSolution(other: Solution): void {
    if (other.volume <= 0) return;
    this.volume += other.volume;
    const closeTemps = Math.abs(f32(other.temperature - this.temperature)) <= f32(0.0000001);
    let energy = 0;
    if (!closeTemps) {
      energy = f32(
        f32(this.getHeatCapacity() * this.temperature) + f32(other.getHeatCapacity() * other.temperature),
      );
    }
    for (const { id, amount } of other.contents) {
      const existing = this.contents.find((q) => q.id === id);
      if (existing) existing.amount += amount;
      else this.contents.push({ id, amount });
    }
    this.heatCapacity = f32(this.heatCapacity + other.heatCapacity);
    if (++this.heatUpdates >= HEAT_CAPACITY_UPDATE_INTERVAL) this.heatDirty = true;
    if (closeTemps) this.heatDirty ||= other.heatDirty;
    else this.temperature = this.heatCapacity === 0 ? 0 : f32(energy / this.heatCapacity);
  }

  /** What the liquid looks like: each reagent blended in by its share so far. */
  color(): string {
    let mixed = [0, 0, 0];
    let total = 0;
    for (const { id, amount } of this.contents) {
      total += amount;
      const color = reagents[id].color;
      mixed = mixed.map((c, i) => c + (parseInt(color.slice(1 + i * 2, 3 + i * 2), 16) - c) * (amount / total));
    }
    return `rgb(${mixed.map(Math.round).join(" ")})`;
  }

  toJSON(): object {
    return { contents: this.contents.map((q) => [q.id, q.amount]), temperature: this.temperature };
  }

  load(saved: { contents: [string, Cents][]; temperature: number }): void {
    this.clear();
    for (const [id, amount] of saved.contents) if (reagents[id]) this.add(id, amount);
    this.temperature = f32(saved.temperature);
  }

  private removeSwap(index: number): void {
    const last = this.contents.pop()!;
    if (index < this.contents.length) this.contents[index] = last;
  }
}

/** A solution as the prototypes describe it: volumes in units. */
export const solutionOf = (maxUnits: number, canReact: boolean): Solution => new Solution(fromDouble(maxUnits), canReact);
