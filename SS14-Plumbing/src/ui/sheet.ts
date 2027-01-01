/** The sprite sheets packed by gen/assets.py. */
import index from "../data/sheets.json" with { type: "json" };
import iconsUrl from "../assets/icons.webp";
import spritesUrl from "../assets/sprites.webp";
import { E, N, S, W } from "../engine/nodes.ts";

type Entry = [start: number, dirs: number, frames: number, delay: number];
interface Sheet { cell: number; columns: number; sprites: Record<string, Entry>; image: HTMLImageElement }

const load = (data: { cell: number; columns: number; sprites: object }, url: string): Sheet => {
  const image = new Image();
  image.src = url;
  return { ...data, sprites: data.sprites as Record<string, Entry>, image };
};
const sprites = load(index.sprites, spritesUrl);
const icons = load(index.icons, iconsUrl);
let pixels: Uint8ClampedArray;

export async function loadSheets(): Promise<void> {
  await Promise.all([sprites.image.decode(), icons.image.decode()]);
  const canvas = document.createElement("canvas");
  canvas.width = sprites.image.width;
  canvas.height = sprites.image.height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(sprites.image, 0, 0);
  pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
}

/** RSI files keep their directions as south, north, east, west. */
const DIR_ROW: Record<number, number> = { [S]: 0, [N]: 1, [E]: 2, [W]: 3 };

function cellOf(sheet: Sheet, name: string, dir: number, seconds: number): [number, number] {
  const entry = sheet.sprites[name];
  if (!entry) throw new Error(`No sprite ${name}`);
  const [start, dirs, frames, delay] = entry;
  const frame = delay ? Math.floor(seconds / delay) % frames : 0;
  const cell = start + (dirs > 1 ? DIR_ROW[dir] * frames : 0) + frame;
  return [(cell % sheet.columns) * sheet.cell, Math.floor(cell / sheet.columns) * sheet.cell];
}

export const lengthOf = (name: string): number => sprites.sprites[name][2] * sprites.sprites[name][3];

const tinted = new Map<string, HTMLCanvasElement>();

function tint(sx: number, sy: number, color: string): HTMLCanvasElement {
  const key = `${sx},${sy},${color}`;
  let canvas = tinted.get(key);
  if (!canvas) {
    canvas = document.createElement("canvas");
    canvas.width = canvas.height = sprites.cell;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(sprites.image, -sx, -sy);
    ctx.globalCompositeOperation = "multiply";
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, sprites.cell, sprites.cell);
    ctx.globalCompositeOperation = "destination-in";
    ctx.drawImage(sprites.image, -sx, -sy);
    if (tinted.size > 500) tinted.clear();
    tinted.set(key, canvas);
  }
  return canvas;
}

export function drawSprite(
  ctx: CanvasRenderingContext2D, name: string, x: number, y: number, size: number, dir = S, seconds = 0, color?: string,
): void {
  const [sx, sy] = cellOf(sprites, name, dir, seconds);
  if (color) ctx.drawImage(tint(sx, sy, color), x, y, size, size);
  else ctx.drawImage(sprites.image, sx, sy, sprites.cell, sprites.cell, x, y, size, size);
}

/** Pictures that belong to one station map: where each is in its image, and its size. */
interface Album { image: HTMLImageElement; places: [x: number, y: number, w: number, h: number][] }
const albums = new Map<string, Album>();

export async function loadPictures(map: string, url: string, places: Album["places"]): Promise<void> {
  const image = new Image();
  image.src = url;
  await image.decode();
  albums.set(map, { image, places });
}

/** Draws a picture of a map at its own size. `x` and `y` are its middle, in tiles. */
export function drawPicture(ctx: CanvasRenderingContext2D, map: string, art: number, x: number, y: number): void {
  const { image, places } = albums.get(map)!;
  const [sx, sy, w, h] = places[art];
  ctx.drawImage(image, sx, sy, w, h, Math.round(x * sprites.cell - w / 2), Math.round(y * sprites.cell - h / 2), w, h);
}

/** Is there anything visible within `reach` pixels of a point of the sprite? */
export function hits(name: string, dir: number, px: number, py: number, reach: number): boolean {
  const [sx, sy] = cellOf(sprites, name, dir, 0);
  for (let y = Math.max(0, Math.floor(py - reach)); y <= Math.min(sprites.cell - 1, py + reach); y++) {
    for (let x = Math.max(0, Math.floor(px - reach)); x <= Math.min(sprites.cell - 1, px + reach); x++) {
      if (pixels[((sy + y) * sprites.image.width + sx + x) * 4 + 3] > 64) return true;
    }
  }
  return false;
}

/** Several sprites stacked in a canvas, for buttons and lists. */
export function picture(size: number, ...layers: { name: string; color?: string }[]): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = sprites.cell;
  canvas.style.width = canvas.style.height = `${size}px`;
  canvas.className = "pixel";
  const ctx = canvas.getContext("2d")!;
  for (const { name, color } of layers) drawSprite(ctx, name, 0, 0, sprites.cell, S, 0, color);
  return canvas;
}

/** One of the RPLD menu's icons, named like the game's file. */
export function icon(name: string, size: number): HTMLCanvasElement {
  const [sx, sy] = cellOf(icons, name, S, 0);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = icons.cell;
  canvas.style.width = canvas.style.height = `${size}px`;
  canvas.className = "pixel";
  canvas.getContext("2d")!.drawImage(icons.image, -sx, -sy);
  return canvas;
}
