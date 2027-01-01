/**
 * Enumerates like a C# Dictionary: a new key takes the slot of the last removed one, not the end.
 * The reactor asks for its targets in this order.
 */
export class SlotMap<V> {
  private slots: ([string, V] | null)[] = [];
  private free: number[] = [];

  get size(): number {
    return this.slots.length - this.free.length;
  }

  private find(key: string): number {
    return this.slots.findIndex((s) => s?.[0] === key);
  }

  get(key: string): V | undefined {
    return this.slots[this.find(key)]?.[1];
  }

  has(key: string): boolean {
    return this.find(key) >= 0;
  }

  set(key: string, value: V): void {
    const index = this.find(key);
    if (index >= 0) this.slots[index] = [key, value];
    else if (this.free.length) this.slots[this.free.pop()!] = [key, value];
    else this.slots.push([key, value]);
  }

  delete(key: string): void {
    const index = this.find(key);
    if (index < 0) return;
    this.slots[index] = null;
    this.free.push(index);
  }

  clear(): void {
    this.slots = [];
    this.free = [];
  }

  *[Symbol.iterator](): Generator<[string, V]> {
    for (const slot of this.slots) if (slot) yield slot;
  }
}
