/** A department cut out of a station map to build in: its floor, its walls and the furniture that is in the way. */
import type { Area } from "./world.ts";

export type TileKind = "floor" | "plating" | "wall" | "rwall" | "window" | "pwindow" | "fixed" | "space" | "lattice";
const WALLS = new Set<TileKind>(["wall", "rwall", "window", "pwindow"]);

export interface Prop {
  /** Its picture, by number */
  art: number;
  /** Its middle, in tiles from the north west corner of the map */
  x: number;
  y: number;
  /** Content.Shared.DrawDepth */
  depth: number;
  /** Whether machines fit there too. Paint and walls have none, because they stay. */
  solid?: boolean;
}

export interface StationMap {
  id: string;
  name: string;
  w: number;
  h: number;
  /** One per tile, row by row from the north west */
  kinds: TileKind[];
  /** Picture of each floor, where it isn't bare plating or lattice */
  skins: (number | null)[];
  props: Prop[];
  /** Tile of the chemistry lab */
  lab: [x: number, y: number];
}

export class Site {
  readonly map: StationMap;
  /** Furniture that was taken away, by its place in the map's props */
  readonly cleared: Set<number>;
  /** Counts up with every change, so the page knows when to paint it again */
  revision = 0;
  /** The map in the coordinates of the sandbox, where 0, 0 is in the middle and north is up */
  readonly area: Area;
  private readonly furniture = new Map<number, number[]>();

  constructor(map: StationMap, cleared: Iterable<number> = []) {
    this.map = map;
    const left = -Math.floor(map.w / 2), top = Math.floor(map.h / 2);
    this.area = { left, right: left + map.w - 1, bottom: top - map.h + 1, top };
    map.props.forEach(({ x, y, solid }, i) => {
      if (solid === undefined) return;
      const at = Math.floor(y) * map.w + Math.floor(x);
      this.furniture.set(at, [...(this.furniture.get(at) ?? []), i]);
    });
    this.cleared = new Set([...cleared].filter((i) => map.props[i]?.solid !== undefined));
  }

  /** The chemistry lab, in the coordinates of the sandbox */
  get lab(): { x: number; y: number } {
    return { x: this.area.left + this.map.lab[0], y: this.area.top - this.map.lab[1] };
  }

  private index(x: number, y: number): number {
    return (this.area.top - y) * this.map.w + x - this.area.left;
  }

  private standing(x: number, y: number): number[] {
    return (this.furniture.get(this.index(x, y)) ?? []).filter((i) => !this.cleared.has(i));
  }

  private kindAt(x: number, y: number): TileKind { return this.map.kinds[this.index(x, y)]; }
  hasFloor(x: number, y: number): boolean { return this.kindAt(x, y) !== "space"; }
  /** Walls, windows and closed doors, where no liquid gets through. */
  isWall(x: number, y: number): boolean {
    return WALLS.has(this.kindAt(x, y)) || (this.kindAt(x, y) === "fixed" && this.isOccupied(x, y));
  }
  /** Is there something that leaves no room for a machine? */
  isOccupied(x: number, y: number): boolean {
    return WALLS.has(this.kindAt(x, y)) || this.standing(x, y).some((i) => this.map.props[i].solid);
  }
  /** Ducts go under the floor tiles and the walls. Only plating and lattice show them. */
  coversDucts(x: number, y: number): boolean {
    return this.map.skins[this.index(x, y)] !== null || WALLS.has(this.kindAt(x, y));
  }
  /** Takes a piece of furniture away, or puts it back. */
  toggle(furniture: number): void {
    if (!this.cleared.delete(furniture)) this.cleared.add(furniture);
    this.revision++;
  }

  /** The piece of furniture on top, or null. */
  furnitureAt(x: number, y: number): number | null {
    const { props } = this.map;
    return this.standing(x, y).sort((a, b) => props[b].depth - props[a].depth || b - a)[0] ?? null;
  }
}
