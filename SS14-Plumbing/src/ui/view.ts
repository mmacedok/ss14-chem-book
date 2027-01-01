/** The map: camera, drawing and working out what is under the pointer. */
import { reagents } from "../engine/data.ts";
import type { Entity } from "../engine/entity.ts";
import { S } from "../engine/nodes.ts";
import type { Site } from "../engine/site.ts";
import { units } from "./dom.ts";
import type { Game } from "./game.ts";
import type { Zone } from "./lessons.ts";
import { bodyOf, connectorsOf, depthOf, layersOf, DUCT_DEPTH, PUDDLE_DEPTH, type Layer } from "./looks.ts";
import { emptyFloor, paintSite, type Scenery } from "./scenery.ts";
import { drawSprite, hits } from "./sheet.ts";

const PIXELS = 32;
const VALID = "rgb(20 180 20)", INVALID = "rgb(180 20 20)";
const GUIDE = "rgb(0 0 148)";
/** How much a T-ray scanner shows of the ducts under a floor */
const REVEALED = 0.8;
const AROUND_LAB = 9;

/** Where the piece in hand would go. `dx`, `dy` point from the tile's centre to the pointer, north up. */
export interface Aim { x: number; y: number; dx: number; dy: number; reach: number }

/** The part of the screen that no panel covers, in pixels */
export interface Clear { left: number; top: number; right: number; bottom: number }

/** Dark chemicals, like iron, would vanish on the dark floor without a light rim. */
const rimOf = (color: string): string => {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16));
  return r * 0.3 + g * 0.59 + b * 0.11 < 100 ? "#ddd" : "#000";
};

export class View {
  /** World point in the middle of the screen; tile centres are whole numbers and north is up */
  x = 0;
  y = 0;
  /** Screen pixels a tile takes */
  scale = 64;
  aim: Aim | null = null;
  /** The aim was tapped and waits for a second tap */
  pinned = false;
  marks: { x: number; y: number; kind: "bad" | "wait" }[] = [];
  /** What a lesson points at: a piece to place, or a tile to look at */
  hint: { x: number; y: number; proto?: string; turns: number } | null = null;
  zones: Zone[] = [];
  /** A tile somebody asked to see, framed for a moment */
  private spotted: { x: number; y: number; until: number } | null = null;
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly game: Game;
  private scenery: { site: Site | null; revision: number; art: Scenery } | null = null;
  private width = 0;
  private height = 0;
  private ratio = 1;

  constructor(canvas: HTMLCanvasElement, game: Game) {
    this.canvas = canvas;
    this.game = game;
    this.ctx = canvas.getContext("2d")!;
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();
  }

  private resize(): void {
    this.ratio = window.devicePixelRatio || 1;
    this.width = this.canvas.clientWidth;
    this.height = this.canvas.clientHeight;
    this.canvas.width = Math.round(this.width * this.ratio);
    this.canvas.height = Math.round(this.height * this.ratio);
  }

  // --- Camera ---

  toWorld(sx: number, sy: number): [number, number] {
    return [this.x + (sx - this.width / 2) / this.scale, this.y - (sy - this.height / 2) / this.scale];
  }

  toScreen(x: number, y: number): [number, number] {
    return [(x - this.x) * this.scale + this.width / 2, (this.y - y) * this.scale + this.height / 2];
  }

  pan(sx: number, sy: number): void {
    const { left, right, bottom, top } = this.game.world.floor;
    this.x = Math.min(Math.max(this.x - sx / this.scale, left), right);
    this.y = Math.min(Math.max(this.y + sy / this.scale, bottom), top);
  }

  /** Zooms keeping the world point under the pointer where it is. */
  zoom(factor: number, sx = this.width / 2, sy = this.height / 2): void {
    const [x, y] = this.toWorld(sx, sy);
    this.scale = Math.min(Math.max(this.scale * factor, 12), 192);
    const [nx, ny] = this.toWorld(sx, sy);
    this.pan((nx - x) * this.scale, (y - ny) * this.scale);
  }

  /** Puts everything that is built, and the rooms of a lesson, in the middle of what nothing covers. A station without a build shows its lab. */
  fit(clear: Clear): void {
    const { site, entities } = this.game.world;
    const all = site && !entities.size ? [{ x: site.lab.x - AROUND_LAB, y: site.lab.y - AROUND_LAB }, { x: site.lab.x + AROUND_LAB, y: site.lab.y + AROUND_LAB }] : [...this.game.world.entities.values(), ...this.zones.flatMap((z) => [{ x: z.left, y: z.bottom }, { x: z.right, y: z.top }])];
    const [xs, ys] = [all.map((e) => e.x), all.map((e) => e.y)];
    const [left, right] = all.length ? [Math.min(...xs), Math.max(...xs)] : [-3, 3];
    const [bottom, top] = all.length ? [Math.min(...ys), Math.max(...ys)] : [-3, 3];
    const [width, height] = [clear.right - clear.left, clear.bottom - clear.top];
    this.scale = Math.min(Math.max(Math.min(width / (right - left + 2), height / (top - bottom + 2)), 12), 80);
    this.x = (left + right) / 2 + (this.width / 2 - (clear.left + clear.right) / 2) / this.scale;
    this.y = (bottom + top) / 2 - (this.height / 2 - (clear.top + clear.bottom) / 2) / this.scale;
  }

  /** Moves a tile to the upper part of the screen, clear of a sheet at the bottom. */
  showAbove(x: number, y: number): void {
    this.x = x;
    this.y = y - (this.height * 0.32) / this.scale;
  }

  /** Brings a tile into view and frames it. */
  lookAt(x: number, y: number, clear: Clear): void {
    const [sx, sy] = this.toScreen(x, y);
    const inside = sx > clear.left + this.scale && sx < clear.right - this.scale && sy > clear.top + this.scale && sy < clear.bottom - this.scale;
    if (!inside) this.pan((clear.left + clear.right) / 2 - sx, (clear.top + clear.bottom) / 2 - sy);
    this.spotted = { x, y, until: this.game.now + 2.5 };
  }

  aimAt(sx: number, sy: number, reach: number): Aim {
    const [wx, wy] = this.toWorld(sx, sy);
    const [x, y] = [Math.round(wx), Math.round(wy)];
    return { x, y, dx: wx - x, dy: wy - y, reach };
  }

  // --- Picking ---

  /** What the pointer touches, topmost first. */
  under({ x, y, dx, dy, reach }: Aim): Entity[] {
    const [px, py] = [(dx + 0.5) * PIXELS, (0.5 - dy) * PIXELS];
    return this.game.world.allAt(x, y)
      .sort((a, b) => depthOf(b.proto) - depthOf(a.proto) || b.id - a.id)
      .filter((e) => layersOf(e, this.game.world.powered).some((l) => hits(l.sprite, l.dir, px - l.dx, py - l.dy, reach)));
  }

  /** What the pointer touches, or else the machine whose tile it is in. */
  near(aim: Aim): Entity | null {
    return this.under(aim)[0] ?? this.game.world.at(aim.x, aim.y).find((e) => !e.isDuct) ?? null;
  }

  // --- Drawing ---

  draw(): void {
    const { ctx, game, ratio } = this;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = "#07070c";
    ctx.fillRect(0, 0, this.width, this.height);
    const { world } = game;
    const { area, floor, covers, things, above } = this.paintScenery();
    const [fx, fy] = this.corner(area.left, area.top);
    const [ex, ey] = this.corner(area.right + 1, area.bottom - 1);
    const band = (canvas?: HTMLCanvasElement) => canvas && ctx.drawImage(canvas, fx, fy, ex - fx, ey - fy);

    const puddles = world.puddles.list.map((p) => ({ depth: PUDDLE_DEPTH, id: 0, hidden: false, draw: () => this.puddle(p.x, p.y, p.solution.color()) }));
    const pieces = [...world.entities.values()].filter((e) => this.visible(e.x, e.y)).map((e) => ({
      depth: depthOf(e.proto), id: e.id, hidden: e.isDuct && (world.site?.coversDucts(e.x, e.y) ?? false),
      draw: () => this.layers(e.x, e.y, layersOf(e, world.powered)),
    }));
    const items = [...puddles, ...pieces].sort((a, b) => a.depth - b.depth || a.id - b.id);
    const draw = (from: number, to: number, hidden = false) => {
      for (const item of items) if (item.hidden === hidden && item.depth > from && item.depth <= to) item.draw();
    };
    band(floor);
    if (!world.site) this.areas();
    draw(-Infinity, DUCT_DEPTH);
    band(covers);
    draw(DUCT_DEPTH, PUDDLE_DEPTH);
    band(things);
    draw(PUDDLE_DEPTH, Infinity);
    band(above);
    ctx.globalAlpha = REVEALED;
    draw(-Infinity, Infinity, true);
    ctx.globalAlpha = 1;

    if (game.flow.shown) this.flow();
    if (game.selected) this.frame(game.selected.x, game.selected.y, "#A88B5E");
    for (const e of game.effects) {
      const [x, y, size] = this.tile(e.x, e.y);
      drawSprite(ctx, e.sprite, x, y, size, S, (game.now - e.since) * e.speed);
    }
    this.suggestion();
    if (this.spotted && game.now < this.spotted.until && Math.floor(game.now * 4) % 4) this.frame(this.spotted.x, this.spotted.y, "#ffe060");
    this.ghost();
    for (const job of game.jobs) this.progress(job.x, job.y, (game.now - job.since) / (job.until - job.since));
    this.popups();
  }

  private paintScenery(): Scenery {
    const { site, floor } = this.game.world;
    const revision = site?.revision ?? 0;
    if (!this.scenery || this.scenery.site !== site || this.scenery.revision !== revision) {
      this.scenery = { site, revision, art: site ? paintSite(site) : emptyFloor(floor) };
    }
    return this.scenery.art;
  }

  /** The rooms a lesson talks about */
  private areas(): void {
    const { ctx } = this;
    ctx.font = "bold 13px 'Noto Sans', sans-serif";
    ctx.textAlign = "left";
    for (const { name, left, right, bottom, top } of this.zones) {
      const [x, y] = this.corner(left, top);
      const [ex, ey] = this.corner(right + 1, bottom - 1);
      ctx.fillStyle = "#a88b5e20";
      ctx.fillRect(x, y, ex - x, ey - y);
      ctx.strokeStyle = "#a88b5e";
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 0.5, y + 0.5, ex - x - 1, ey - y - 1);
      this.words(name, x + 6, y - 6);
    }
  }

  /** Lines where chemicals went, drops on their way, and a mark on whatever is wrong. */
  private flow(): void {
    const { ctx, game: { flow, clock } } = this;
    const { focus } = flow;
    const width = Math.max(2, this.scale / 18);
    ctx.lineCap = "round";
    for (const { from, to, ids } of flow.stretches.values()) {
      const shown = focus ? [...ids].filter((id) => id === focus) : [...ids];
      const [ax, ay] = this.toScreen(...from);
      const [bx, by] = this.toScreen(...to);
      const upright = Math.abs(bx - ax) < Math.abs(by - ay);
      shown.forEach((id, i) => {
        const shift = (i - (shown.length - 1) / 2) * width;
        const [sx, sy] = upright ? [shift, 0] : [0, shift];
        for (const [color, extra] of [[rimOf(reagents[id].color), 2], [reagents[id].color, 0]] as const) {
          ctx.strokeStyle = color;
          ctx.lineWidth = width + extra;
          ctx.globalAlpha = 0.75;
          ctx.beginPath();
          ctx.moveTo(ax + sx, ay + sy);
          ctx.lineTo(bx + sx, by + sy);
          ctx.stroke();
        }
      });
    }
    ctx.lineCap = "butt";
    ctx.font = "bold 12px 'Noto Sans', sans-serif";
    ctx.textAlign = "center";
    for (const { drop, x, y } of flow.flying(clock)) {
      ctx.globalAlpha = !focus || drop.id === focus ? 1 : 0.15;
      const [sx, sy] = this.toScreen(x, y);
      const size = Math.max(4, this.scale * (0.09 + 0.05 * Math.min(drop.amount / 2000, 1)));
      ctx.fillStyle = reagents[drop.id].color;
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(sx, sy, size, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      if (this.scale < 40 || !(drop.alone || drop.id === focus)) continue;
      this.words(`${reagents[drop.id].name} ${units(drop.amount)}u`, sx, sy - size - 5);
    }
    ctx.globalAlpha = 1;
    for (const { x, y, kind } of this.marks) {
      const [sx, sy] = this.toScreen(x + 0.36, y + 0.36);
      ctx.fillStyle = kind === "bad" ? "#d03030" : "#c08a20";
      ctx.fillRect(sx - 8, sy - 8, 16, 16);
      ctx.fillStyle = "#fff";
      ctx.fillText("!", sx, sy + 4);
    }
  }

  private words(text: string, x: number, y: number): void {
    this.ctx.lineWidth = 3;
    this.ctx.strokeStyle = "#000";
    this.ctx.fillStyle = "#fff";
    this.ctx.strokeText(text, x, y);
    this.ctx.fillText(text, x, y);
  }

  /** A see-through piece where a lesson suggests one. */
  private suggestion(): void {
    if (!this.hint) return;
    const { x, y, proto, turns } = this.hint;
    const [left, top, size] = this.tile(x, y);
    this.ctx.globalAlpha = 0.45 + 0.25 * Math.sin(this.game.now * 4);
    if (proto) {
      this.layers(x, y, connectorsOf(proto, turns, []));
      const body = bodyOf(proto, turns);
      drawSprite(this.ctx, body.sprite, left, top, size, body.dir, 0);
    }
    this.ctx.globalAlpha = 1;
    this.frame(x, y, "#ffe060");
  }

  private corner(x: number, y: number): [number, number] {
    const [sx, sy] = this.toScreen(x - 0.5, y + 0.5);
    return [Math.round(sx * this.ratio) / this.ratio, Math.round(sy * this.ratio) / this.ratio];
  }

  /** Screen corner and size of a tile, on whole device pixels so tiles never leave seams. */
  private tile(x: number, y: number): [number, number, number] {
    const [left, top] = this.corner(x, y);
    return [left, top, this.corner(x + 1, y)[0] - left];
  }

  private visible(x: number, y: number): boolean {
    const [left, top, size] = this.tile(x, y);
    return left > -size && top > -size && left < this.width && top < this.height;
  }

  private layers(x: number, y: number, layers: Layer[]): void {
    const [left, top, size] = this.tile(x, y);
    const pixel = size / PIXELS;
    for (const l of layers) {
      const shake = l.jitters ? Math.sin(this.game.now * 90) * pixel : 0;
      drawSprite(this.ctx, l.sprite, left + l.dx * pixel + shake, top + l.dy * pixel, size, l.dir, this.game.now, l.color);
    }
  }

  /** Puddles join up with neighbouring ones: bit 1 north, 2 south, 4 east, 8 west. */
  private puddle(x: number, y: number, color: string): void {
    const at = (px: number, py: number) => this.game.world.puddles.at(px, py) !== undefined;
    const joined = (at(x, y + 1) ? 1 : 0) + (at(x, y - 1) ? 2 : 0) + (at(x + 1, y) ? 4 : 0) + (at(x - 1, y) ? 8 : 0);
    const [left, top, size] = this.tile(x, y);
    this.ctx.globalAlpha = 0.7;
    drawSprite(this.ctx, `puddle/splat${joined}`, left, top, size, S, 0, color);
    this.ctx.globalAlpha = 1;
  }

  private ghost(): void {
    const { aim, ctx, game } = this;
    if (!aim) return;
    const [left, top, size] = this.tile(aim.x, aim.y);
    if (game.tool === "machines") return this.machineGhost(aim, left, top, size);
    if (game.tool !== "rpld") {
      if (this.near(aim) || (game.tool === "container" && game.world.isOpen(aim.x, aim.y))) this.frame(aim.x, aim.y, "#ffffff80");
      return;
    }
    const { gun, world } = game;
    const layer = gun.layerFor(aim.dx, aim.dy);
    const target = this.under(aim)[0] ?? null;
    const clears = gun.recipe.mode === "Deconstruct" && !target && (world.site?.furnitureAt(aim.x, aim.y) ?? null) !== null;
    const valid = world.hasFloor(aim.x, aim.y) && (clears || gun.use(world, aim.x, aim.y, layer, target).ok);
    if (this.pinned) this.frame(aim.x, aim.y, valid ? "#40e040" : "#ff5050");
    if (gun.recipe.mode === "Deconstruct") {
      drawSprite(ctx, "rcd/deconstructPreview", left, top, size, S, game.now, valid ? undefined : INVALID);
      return;
    }
    if (valid && gun.replaces(world, aim.x, aim.y, layer).length) this.frame(aim.x, aim.y, "#e0a030");
    if (gun.recipe.hasLayers && gun.mode === "free") {
      ctx.fillStyle = GUIDE;
      for (const step of [-1, 0, 1]) {
        ctx.beginPath();
        ctx.arc(left + size * (0.5 + step * 0.125), top + size * (0.5 - step * 0.125), size * 0.05, 0, Math.PI * 2);
        ctx.fill();
        // The game leaves the three dots alike. A rim on the one in use is a help for learning.
        if (step !== [0, 1, -1][layer]) continue;
        ctx.strokeStyle = "#fff";
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    }
    const proto = gun.protoFor(layer);
    const body = bodyOf(proto, gun.turns);
    ctx.globalAlpha = 0.5;
    // The game previews the body alone. The coloured sides are a help for learning which way a machine faces.
    if (valid) this.layers(aim.x, aim.y, connectorsOf(proto, gun.turns, []));
    drawSprite(ctx, body.sprite, left, top, size, body.dir, 0, valid ? VALID : INVALID);
    ctx.globalAlpha = 1;
  }

  /** The same preview for a machine from the other menu. */
  private machineGhost(aim: Aim, left: number, top: number, size: number): void {
    const { ctx, game: { placer, world, now } } = this;
    const target = this.near(aim);
    const clears = placer.removing && !target && (world.site?.furnitureAt(aim.x, aim.y) ?? null) !== null;
    const valid = world.hasFloor(aim.x, aim.y) && (clears || placer.use(world, aim.x, aim.y, target).ok);
    if (this.pinned) this.frame(aim.x, aim.y, valid ? "#40e040" : "#ff5050");
    if (placer.removing) return drawSprite(ctx, "rcd/deconstructPreview", left, top, size, S, now, valid ? undefined : INVALID);
    const body = bodyOf(placer.machine.id, placer.turns);
    ctx.globalAlpha = 0.5;
    if (valid) this.layers(aim.x, aim.y, connectorsOf(placer.machine.id, placer.turns, []));
    drawSprite(ctx, body.sprite, left, top + (body.dy * size) / PIXELS, size, body.dir, 0, valid ? VALID : INVALID);
    ctx.globalAlpha = 1;
  }

  private frame(x: number, y: number, color: string): void {
    const [left, top, size] = this.tile(x, y);
    this.ctx.strokeStyle = color;
    this.ctx.lineWidth = Math.max(1, size / 32);
    this.ctx.strokeRect(left + 0.5, top + 0.5, size - 1, size - 1);
  }

  private progress(x: number, y: number, done: number): void {
    const [left, top, size] = this.tile(x, y);
    const height = Math.max(4, size / 8);
    this.ctx.fillStyle = "#1b1b1e";
    this.ctx.fillRect(left, top - height - 2, size, height);
    this.ctx.fillStyle = `hsl(${Math.min(done, 1) * 120} 70% 45%)`;
    this.ctx.fillRect(left + 1, top - height - 1, (size - 2) * Math.min(done, 1), height - 2);
  }

  /** Popups, floating up from their tile and fading out. */
  private popups(): void {
    const { ctx, game } = this;
    ctx.font = "italic 13px 'Noto Sans', sans-serif";
    ctx.textAlign = "center";
    ctx.lineWidth = 3;
    ctx.strokeStyle = "#000";
    ctx.fillStyle = "#fff";
    for (const p of game.popups) {
      const age = game.now - p.since;
      const [sx, sy] = this.toScreen(p.x, p.y);
      const half = ctx.measureText(p.text).width / 2 + 6;
      const x = half * 2 > this.width ? this.width / 2 : Math.min(Math.max(sx, half), this.width - half);
      const y = sy - this.scale * 0.6 - age * 14;
      ctx.globalAlpha = Math.min(1, (3 - age) * 2);
      ctx.strokeText(p.text, x, y, this.width - 12);
      ctx.fillText(p.text, x, y, this.width - 12);
    }
    ctx.globalAlpha = 1;
  }
}
