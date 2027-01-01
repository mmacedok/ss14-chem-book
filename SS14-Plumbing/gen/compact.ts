/**
 * Finds the smallest build for a number of machines, with the synthesizers side by side as far as they go. Which chemical goes where makes no difference to the shape: all
 * sources are alike, and so are all reactors. Everything stays on the primary layer, one piece to a tile, so that
 * anybody can copy it from a picture.
 *
 * With a filter there is one network: sources and both ends of every reactor, with the filter as the only way out.
 * Without one, sources and reactor inlets are on one network, reactor outlets and the dispenser on another.
 */
import { entities } from "../src/engine/data.ts";
import { E, N, parseDir, rotate, S, W } from "../src/engine/nodes.ts";

/** How many of each machine: [synthesizers, inputs, reactors, filter or not]. */
export type Shape = [synthesizers: number, inputs: number, reactors: number, filter: boolean];
export interface Piece { p: string; x: number; y: number; r: number }

const SIDES = [N, E, S, W];
const STEP = { [N]: [0, 1], [E]: [1, 0], [S]: [0, -1], [W]: [-1, 0] } as Record<number, [number, number]>;
const OPPOSITE = { [N]: S, [S]: N, [E]: W, [W]: E } as Record<number, number>;

/** Kinds of tile. Ducts are of the first network or of the second. */
const EMPTY = 0, SYNTH = 1, INPUT = 2, REACTOR = 3, FILTER = 4, DISPENSER = 5, DUCT = 6, OUT_DUCT = 7;
const PROTO: Record<number, string> = {
  [SYNTH]: "PlumbingSynthesizer", [INPUT]: "PlumbingInput", [REACTOR]: "PlumbingReactor", [FILTER]: "PlumbingInlineFilter", [DISPENSER]: "PlumbingSmartDispenser",
};
const TURNS: Record<number, number> = { [SYNTH]: 4, [REACTOR]: 4, [FILTER]: 4 };
const sidesOf = (proto: string, turns: number, names?: RegExp): number =>
  entities[proto].nodes.filter((n) => !names || names.test(n.name)).reduce((mask, n) => mask | rotate(parseDir(n.dir), turns), 0);
/** At kind * 4 + turns: the sides on the first network and those on the second. */
const FIRST = new Uint8Array(32), SECOND = new Uint8Array(32);
for (let r = 0; r < 4; r++) {
  for (const kind of [SYNTH, INPUT]) FIRST[kind * 4 + r] = sidesOf(PROTO[kind], r);
  for (const kind of [REACTOR, FILTER]) {
    FIRST[kind * 4 + r] = sidesOf(PROTO[kind], r, /inlet/);
    SECOND[kind * 4 + r] = sidesOf(PROTO[kind], r, /outlet/);
  }
  SECOND[DISPENSER * 4 + r] = SECOND[OUT_DUCT * 4 + r] = FIRST[DUCT * 4 + r] = 15;
}
/** The same for a build with a filter: what reactors make goes back to the first network. */
const FIRST_LOOP = FIRST.map((sides, i) => (i >> 2 === REACTOR ? sides | SECOND[i] : sides));
const SECOND_LOOP = SECOND.map((sides, i) => (i >> 2 === REACTOR ? 0 : sides));

/** What one more piece of synthesizers counts for, next to a fault. Tries take turns: crowded floors need a light hand. */
const SCATTER_WEIGHTS = [0.4, 0.2, 0.1];
const TIDY_TRIES = 90;

/** A small generator of its own, so that the same shape always gives the same build. */
function random(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

class Board {
  readonly kinds: Uint8Array;
  readonly turns: Uint8Array;
  private readonly next: Int16Array; // The tile on each side, or -1.
  private readonly parent: Int16Array;
  private readonly width: number;
  private readonly height: number;
  private readonly filter: boolean;
  private readonly first: Uint8Array;
  private readonly second: Uint8Array;

  constructor(width: number, height: number, filter: boolean) {
    this.width = width;
    this.height = height;
    this.filter = filter;
    this.first = filter ? FIRST_LOOP : FIRST;
    this.second = filter ? SECOND_LOOP : SECOND;
    this.kinds = new Uint8Array(width * height);
    this.turns = new Uint8Array(width * height);
    this.parent = new Int16Array(width * height * 2);
    this.next = new Int16Array(width * height * 4);
    for (let i = 0; i < width * height; i++) SIDES.forEach((side, s) => {
      const x = (i % width) + STEP[side][0], y = Math.floor(i / width) + STEP[side][1];
      this.next[i * 4 + s] = x < 0 || y < 0 || x >= width || y >= height ? -1 : y * width + x;
    });
  }

  private find(a: number): number {
    while (this.parent[a] !== a) a = this.parent[a] = this.parent[this.parent[a]];
    return a;
  }

  /** What is wrong with it: ends that aren't joined, networks that touch, and tanks nobody can reach. Zero is a build that works. */
  faults(): number {
    const { kinds, turns, next, parent, first: ones, second: twos } = this;
    const size = kinds.length;
    let faults = 0;
    // Each tile has a place for the first network, or for its first end, and one for the second. A reactor's two ends are apart.
    for (let i = 0; i < size * 2; i++) parent[i] = i;
    for (let i = 0; i < size; i++) {
      const a = ones[kinds[i] * 4 + turns[i]], b = twos[kinds[i] * 4 + turns[i]];
      if (!(a | b)) continue;
      for (let s = 0; s < 2; s++) { // North and east are enough: the other sides are some other tile's.
        const j = next[i * 4 + s];
        if (j < 0) continue;
        const side = s ? E : N, back = s ? W : S;
        const c = ones[kinds[j] * 4 + turns[j]], d = twos[kinds[j] * 4 + turns[j]];
        if ((a & side && d & back) || (b & side && c & back)) {
          // Ducts just don't open to the other network. Machines can't help it.
          if (kinds[i] < DUCT && kinds[j] < DUCT) faults += 2;
        } else if ((a & side && c & back) || (b & side && d & back)) {
          parent[this.find(this.end(i, side))] = this.find(this.end(j, back));
        }
      }
    }
    let first = -1, second = -1;
    for (let i = 0; i < size; i++) {
      if (kinds[i] === SYNTH || kinds[i] === INPUT) first = this.find(i * 2);
      if (kinds[i] === DISPENSER) second = this.find(i * 2 + 1);
    }
    for (let i = 0; i < size; i++) {
      const kind = kinds[i], x = i % this.width, y = Math.floor(i / this.width);
      if (kind === EMPTY || kind >= DUCT) continue;
      if (kind === SYNTH || kind === INPUT || kind === REACTOR || kind === FILTER) if (this.find(i * 2) !== first) faults++;
      if (kind === REACTOR && this.find(i * 2 + 1) !== (this.filter ? first : second)) faults++;
      if (kind === FILTER && this.find(i * 2 + 1) !== second) faults++;
      if ((kind === INPUT || kind === DISPENSER) && x > 0 && y > 0 && x < this.width - 1 && y < this.height - 1) faults++;
    }
    return faults;
  }

  /** In how many pieces the synthesizers are: rows of them side by side, and groups of rows that touch. */
  scatter(): number {
    const { kinds, next, parent } = this;
    let rows = 0, groups = 0;
    for (let i = 0; i < kinds.length; i++) parent[i] = i;
    for (let i = 0; i < kinds.length; i++) {
      if (kinds[i] !== SYNTH) continue;
      groups++;
      const above = next[i * 4], right = next[i * 4 + 1];
      if (right < 0 || kinds[right] !== SYNTH) rows++;
      for (const j of [above, right]) {
        if (j < 0 || kinds[j] !== SYNTH || this.find(i) === this.find(j)) continue;
        parent[this.find(i)] = this.find(j);
        groups--;
      }
    }
    return rows + groups;
  }

  /** Which of a tile's two places a side belongs to. */
  private end(i: number, side: number): number {
    const kind = this.kinds[i];
    if (kind === REACTOR || kind === FILTER) return i * 2 + (FIRST[kind * 4 + this.turns[i]] & side ? 0 : 1);
    return i * 2 + (kind === DISPENSER || kind === OUT_DUCT ? 1 : 0);
  }

  pieces(): Piece[] {
    const { kinds, turns, next } = this;
    return [...kinds].flatMap((kind, i): Piece[] => {
      const x = i % this.width, y = Math.floor(i / this.width);
      if (kind === EMPTY) return [];
      if (kind < DUCT) return [{ p: PROTO[kind], x, y, r: this.turns[i] }];
      const own = kind === DUCT ? this.first : this.second;
      const joined = SIDES.reduce((mask, side, s) => {
        const j = next[i * 4 + s];
        return j >= 0 && own[kinds[j] * 4 + turns[j]] & OPPOSITE[side] ? mask | side : mask;
      }, 0);
      for (const shape of ["Straight", "Bend", "TJunction", "Fourway"]) for (let r = 0; r < 4; r++) {
        if (sidesOf(`PlumbingDuct${shape}`, r) === joined) return [{ p: `PlumbingDuct${shape}`, x, y, r }];
      }
      throw new Error("A duct that leads nowhere");
    });
  }
}

/**
 * Looks for a build of these machines on a floor of this size, by moving pieces around and keeping what helps.
 * Takes the first one that works, or, when tidy, the one of all tries with the synthesizers in the fewest pieces.
 */
function search(shape: Shape, width: number, height: number, tries: number, tidy: boolean): Board | null {
  const [synths, inputs, reactors, filter] = shape;
  const size = width * height;
  const machines = [...Array(synths).fill(SYNTH), ...Array(inputs).fill(INPUT), ...Array(reactors).fill(REACTOR), ...(filter ? [FILTER] : []), DISPENSER];
  if (machines.length > size) return null;
  const board = new Board(width, height, filter);
  const { kinds, turns } = board;
  const chance = random(width * 1000 + height * 100 + synths * 10 + inputs * 7 + reactors);
  const pick = (n: number): number => Math.floor(chance() * n);
  const steps = 1500 * size;
  const least = tidy && synths ? Math.ceil(synths / width) + 1 : 0;
  const scatter = (): number => (tidy ? board.scatter() : 0);
  let best: { scatter: number; kinds: Uint8Array; turns: Uint8Array } | null = null;
  for (let attempt = 0; attempt < tries; attempt++) {
    const weight = SCATTER_WEIGHTS[attempt % SCATTER_WEIGHTS.length];
    kinds.fill(DUCT);
    machines.forEach((kind, i) => { kinds[i] = kind; });
    for (let i = size - 1; i > 0; i--) {
      const j = pick(i + 1);
      [kinds[i], kinds[j]] = [kinds[j], kinds[i]];
      turns[i] = pick(4);
    }
    let faults = board.faults(), pieces = scatter();
    for (let step = 0; step < steps && best?.scatter !== least; step++) {
      const heat = 1.2 * (1 - step / steps) + 0.08;
      const i = pick(size), j = pick(size), kind = kinds[i], turn = turns[i], otherKind = kinds[j], otherTurn = turns[j];
      if (i === j || chance() < 0.4) {
        if (TURNS[kind]) turns[i] = pick(4);
        else if (!filter && kind >= DUCT) kinds[i] = kind === DUCT ? OUT_DUCT : DUCT;
        else continue;
      } else {
        kinds[i] = otherKind; turns[i] = otherTurn;
        kinds[j] = kind; turns[j] = turn;
        if (TURNS[kind] && chance() < 0.5) turns[j] = pick(4);
      }
      const nowFaults = board.faults(), nowPieces = scatter();
      const worse = nowFaults - faults + (nowPieces - pieces) * weight;
      if (worse <= 0 || chance() < Math.exp(-worse / heat)) {
        faults = nowFaults;
        pieces = nowPieces;
        if (!faults && pieces < (best?.scatter ?? Infinity)) best = { scatter: pieces, kinds: kinds.slice(), turns: turns.slice() };
      } else {
        kinds[j] = otherKind; turns[j] = otherTurn;
        kinds[i] = kind; turns[i] = turn;
      }
    }
    if (best?.scatter === least) break;
  }
  if (!best) return null;
  kinds.set(best.kinds);
  turns.set(best.turns);
  // Ducts that nothing needs go away.
  for (let i = 0; i < size; i++) {
    if (kinds[i] < DUCT) continue;
    const duct = kinds[i];
    kinds[i] = EMPTY;
    if (board.faults()) kinds[i] = duct;
  }
  return board;
}

/** The tidiest build found on a floor of this size, or null if none works. */
export const tidiest = (shape: Shape, width: number, height: number): Piece[] | null => search(shape, width, height, TIDY_TRIES, true)?.pieces() ?? null;

/** The smallest build found: the least floor, and among equals the squarest. Then the tidiest of that size. */
export function compact(shape: Shape, tries = 200): Piece[] {
  const least = shape[0] + shape[1] + shape[2] + (shape[3] ? 2 : 1);
  for (let area = least; ; area++) {
    for (let height = Math.floor(Math.sqrt(area)); height >= 2; height--) {
      const width = area / height;
      if (!Number.isInteger(width) || width > height * 3) continue;
      const found = search(shape, width, height, tries, false);
      if (found) return tidiest(shape, width, height) ?? found.pieces();
    }
  }
}
