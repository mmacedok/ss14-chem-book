/**
 * The duct graph: PlumbingNode, PipeNode and NodeGroupSystem.
 * Ported step by step because the order of a network's nodes decides which machine is pulled from first.
 */
export const N = 1, S = 2, W = 4, E = 8;
const MASKS: Record<string, number> = {
  North: N, South: S, West: W, East: E, Longitudinal: N | S, Lateral: W | E,
  NWBend: N | W, NEBend: N | E, SWBend: S | W, SEBend: S | E,
  TNorth: N | W | E, TSouth: S | W | E, TWest: W | N | S, TEast: E | N | S, Fourway: N | S | W | E,
};
const LAYERS: Record<string, number> = { Primary: 0, Secondary: 1, Tertiary: 2 };

export const opposite = (dir: number): number => (dir === N ? S : dir === S ? N : dir === E ? W : E);
export const offset = (dir: number): [number, number] => (dir === N ? [0, 1] : dir === S ? [0, -1] : dir === E ? [1, 0] : [-1, 0]);

/** Quarter turns are counterclockwise with north up, like the game's angles. */
export function rotate(mask: number, turns: number): number {
  for (let i = 0; i < turns % 4; i++) {
    mask = (mask & N ? W : 0) | (mask & W ? S : 0) | (mask & S ? E : 0) | (mask & E ? N : 0);
  }
  return mask;
}

export const parseDir = (name: string): number => {
  const mask = MASKS[name];
  if (mask === undefined) throw new Error(`Unknown pipe direction ${name}`);
  return mask;
};
export const parseLayer = (layer: string | number): number => (typeof layer === "number" ? layer : LAYERS[layer]);

export interface NodeOwner {
  id: number;
  x: number;
  y: number;
  anchored: boolean;
  isDuct: boolean;
  nodes: PlumbingNode[];
  /** Outlets that share one network inside the machine */
  bridgedOutlets: Set<string> | null;
  manifold: { a: Set<string>; b: Set<string> } | null;
}

export class PlumbingNode {
  dir: number;
  net: Net | null = null;
  deleting = false;
  flagged = false;
  floodGen = 0;
  reachGen = 0;
  readonly reachable = new Set<PlumbingNode>();
  readonly owner: NodeOwner;
  readonly name: string;
  readonly baseDir: number;
  layer: number;

  constructor(owner: NodeOwner, name: string, baseDir: number, layer: number, turns: number) {
    this.owner = owner;
    this.name = name;
    this.baseDir = baseDir;
    this.layer = layer;
    this.dir = rotate(baseDir, turns);
  }

  turnTo(turns: number): void {
    this.dir = rotate(this.baseDir, turns);
  }
}

export class Net {
  remaking = false;
  readonly id: number;
  readonly nodes: PlumbingNode[];

  constructor(id: number, nodes: PlumbingNode[]) {
    this.id = id;
    this.nodes = nodes;
  }
}

const has = (mask: number, dir: number): boolean => (mask & dir) !== 0;

export class NodeGraph {
  private toRemake = new Set<Net>();
  private toReflood: PlumbingNode[] = [];
  private toRemove = new Set<PlumbingNode>();
  private gen = 1;
  private nextId = 1;
  /** Which duct each machine side settled on. The game never forgets the entries of deleted machines. */
  private selected = new Map<string, number>();
  private readonly at: (x: number, y: number) => readonly NodeOwner[];

  /** `at` lists what is anchored on a tile, oldest first. */
  constructor(at: (x: number, y: number) => readonly NodeOwner[]) {
    this.at = at;
  }

  queueReflood(node: PlumbingNode): void {
    if (node.flagged) return;
    node.flagged = true;
    this.toReflood.push(node);
  }

  /** The node moved to another layer: its whole network is worked out again. */
  layerChanged(node: PlumbingNode): void {
    if (node.net) this.queueRemake(node.net);
    else this.queueReflood(node);
  }

  queueRemove(node: PlumbingNode): void {
    this.toRemove.add(node);
  }

  private queueRemake(net: Net): void {
    if (net.remaking) return;
    net.remaking = true;
    this.toRemake.add(net);
    for (const node of net.nodes) this.queueReflood(node);
  }

  update(): boolean {
    if (!this.toRemake.size && !this.toReflood.length && !this.toRemove.size) return false;
    for (const node of this.toRemove) {
      if (!node.net) continue;
      const net = node.net;
      node.net = null;
      this.queueRemake(net);
    }
    this.gen++;
    for (let i = 0; i < this.toReflood.length; i++) {
      const node = this.toReflood[i];
      if (node.deleting) continue;
      this.resetReach(node);
      if (node.net) this.queueRemake(node.net);
      for (const other of this.connections(node)) {
        this.resetReach(other);
        if (other.net) this.queueRemake(other.net);
        node.reachable.add(other);
        other.reachable.add(node);
      }
    }
    for (const node of this.toReflood) {
      node.flagged = false;
      if (node.floodGen === this.gen || node.deleting) continue;
      const nodes = this.flood(node);
      const net = new Net(this.nextId++, nodes);
      for (const member of nodes) member.net = net;
    }
    this.toReflood = [];
    this.toRemake.clear();
    this.toRemove.clear();
    return true;
  }

  private resetReach(node: PlumbingNode): void {
    if (node.reachGen === this.gen) return;
    node.reachable.clear();
    node.reachGen = this.gen;
  }

  private flood(root: PlumbingNode): PlumbingNode[] {
    const nodes: PlumbingNode[] = [];
    const stack = [root];
    root.floodGen = this.gen;
    for (let node = stack.pop(); node; node = stack.pop()) {
      nodes.push(node);
      for (const next of node.reachable) {
        if (next.floodGen === this.gen) continue;
        next.floodGen = this.gen;
        stack.push(next);
      }
    }
    return nodes;
  }

  private *connections(node: PlumbingNode): Generator<PlumbingNode> {
    if (!node.owner.anchored) return;
    const seen = new Set<PlumbingNode>();
    for (const other of this.reachableFrom(node)) {
      if (seen.has(other) || !other.owner.anchored || other.deleting) continue;
      seen.add(other);
      yield other;
    }
  }

  private *facing(node: PlumbingNode, dir: number): Generator<PlumbingNode> {
    const [dx, dy] = offset(dir);
    for (const owner of this.at(node.owner.x + dx, node.owner.y + dy)) {
      for (const other of owner.nodes) if (has(other.dir, opposite(dir))) yield other;
    }
  }

  private *reachableFrom(node: PlumbingNode): Generator<PlumbingNode> {
    const { owner, name } = node;
    if (owner.manifold) {
      const { a, b } = owner.manifold;
      const across = a.has(name) ? b : b.has(name) ? a : null;
      if (across) for (const other of owner.nodes) if (across.has(other.name)) yield other;
    }
    if (!owner.isDuct) {
      if (owner.bridgedOutlets?.has(name)) {
        for (const other of owner.nodes) if (other !== node && owner.bridgedOutlets.has(other.name)) yield other;
      }
      const chosen: PlumbingNode[] = [];
      for (const dir of [N, S, E, W]) {
        if (!has(node.dir, dir)) continue;
        const key = `${owner.id}/${name}/${dir}`;
        const first = this.facing(node, dir).next().value as PlumbingNode | undefined;
        if (!first) {
          this.selected.delete(key);
          continue;
        }
        this.selected.set(key, first.owner.id);
        node.layer = first.layer; // machines take the layer of the duct they meet
        chosen.push(first);
      }
      yield* chosen;
      return;
    }
    for (const dir of [N, S, E, W]) {
      if (!has(node.dir, dir)) continue;
      for (const other of this.facing(node, dir)) {
        if (other.owner.isDuct) continue;
        const pick = this.selected.get(`${other.owner.id}/${other.name}/${opposite(dir)}`);
        if (pick === undefined || pick === owner.id) yield other;
      }
    }
    for (const dir of [N, S, W, E]) {
      if (!has(node.dir, dir)) continue;
      for (const other of this.facing(node, dir)) if (other.layer === node.layer) yield other;
    }
  }
}
