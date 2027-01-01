/** Everything on the map that never moves, painted once, in bands so that ducts and machines go in between. */
import type { Area } from "../engine/world.ts";
import type { Site } from "../engine/site.ts";
import { drawPicture, drawSprite } from "./sheet.ts";

const PIXELS = 32;
/** Content.Shared.DrawDepth */
const DUCTS = -17, PUDDLES = -10, OVER_MACHINES = 2;

export interface Scenery {
  /** What it covers, in tiles */
  area: Area;
  floor: HTMLCanvasElement;
  /** Catwalks and vents, on top of the ducts */
  covers?: HTMLCanvasElement;
  /** Walls and furniture, on top of the puddles */
  things?: HTMLCanvasElement;
  /** Signs, lamps and doors, on top of the machines */
  above?: HTMLCanvasElement;
}

function sheet(columns: number, rows: number): CanvasRenderingContext2D {
  return Object.assign(document.createElement("canvas"), { width: columns * PIXELS, height: rows * PIXELS }).getContext("2d")!;
}

/** Bare plating with a rim of lattice. Ducts only show on plating: floor tiles cover them. */
export function emptyFloor({ left, right, bottom, top }: Area): Scenery {
  const [columns, rows] = [right - left + 3, top - bottom + 3];
  const ctx = sheet(columns, rows);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < columns; x++) {
      const rim = x === 0 || y === 0 || x === columns - 1 || y === rows - 1;
      drawSprite(ctx, rim ? "tile/lattice" : "tile/plating", x * PIXELS, y * PIXELS, PIXELS);
    }
  }
  return { area: { left: left - 1, right: right + 1, bottom: bottom - 1, top: top + 1 }, floor: ctx.canvas };
}

export function paintSite({ map, area, cleared }: Site): Scenery {
  const floor = sheet(map.w, map.h);
  map.kinds.forEach((kind, at) => {
    const [x, y, skin] = [at % map.w, Math.floor(at / map.w), map.skins[at]];
    if (skin !== null) drawPicture(floor, map.id, skin, x + 0.5, y + 0.5);
    else if (kind !== "space") drawSprite(floor, kind === "lattice" ? "tile/lattice" : "tile/plating", x * PIXELS, y * PIXELS, PIXELS);
  });
  const props = map.props.filter((_, i) => !cleared.has(i)).sort((a, b) => a.depth - b.depth || a.y - b.y);
  const paint = (ctx: CanvasRenderingContext2D, from: number, below: number): HTMLCanvasElement => {
    for (const p of props) if (p.depth >= from && p.depth < below) drawPicture(ctx, map.id, p.art, p.x, p.y);
    return ctx.canvas;
  };
  return {
    area, floor: paint(floor, -Infinity, DUCTS), covers: paint(sheet(map.w, map.h), DUCTS, PUDDLES),
    things: paint(sheet(map.w, map.h), PUDDLES, OVER_MACHINES), above: paint(sheet(map.w, map.h), OVER_MACHINES, Infinity),
  };
}
