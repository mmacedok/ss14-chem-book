import { entities, loc, maxCharges, reagents, recipes, source, type Recipe } from "../engine/data.ts";
import type { Entity } from "../engine/entity.ts";
import { fromInt } from "../engine/fixed.ts";
import { LAYER_NAMES, MODES, type Mode } from "../engine/rpld.ts";
import type { Site } from "../engine/site.ts";
import { summarize } from "../engine/summary.ts";
import { button, h, refresh, units } from "./dom.ts";
import { EXAMPLES } from "./examples.ts";
import { explain } from "./explain.ts";
import { FlowPanel } from "./flow-panel.ts";
import { CONTAINERS, DECONSTRUCT, Game, labelOf, recipeOf, TRANSFER_AMOUNTS, type Tool } from "./game.ts";
import { LessonPanel } from "./lesson-panel.ts";
import { layerOf, LESSONS, pieceIds, sameWay, type Lesson } from "./lessons.ts";
import {
  formatWhen, getBuild, keepAuthor, listBuilds, publishBuild, reagentChip,
  renderMetaRow, renderPartsBreakdown, renderSummaryChips, savedAuthor, type PublishedBuild,
} from "./library.ts";
import { mapsWindow, siteOf } from "./maps.ts";
import { containerPicture, describe, findReagent, hasWindow, openMachine, reagentPicker } from "./machine-windows.ts";
import { iconOf, RadialMenu } from "./radial.ts";
import { decode, encode, keep, kept, type Build } from "./share.ts";
import { icon, loadSheets, picture } from "./sheet.ts";
import { View, type Aim, type Clear } from "./view.ts";
import { Sounds } from "./sounds.ts";
import { isPhone, Windows } from "./windows.ts";
import "./style.css";

const DEFAULT_SLOTS = ["DuctStraight", "DuctBend", "DuctTJunction", "DuctFourway", "Input", "Output", "Synthesizer", "Reactor", "PillPress"]
  .map((id) => `PlumbingRpld${id}`);
const LONG_PRESS = 450;
const TAP_SLACK = 8;
/** How far from a sprite's pixels a click still counts, in sprite pixels */
const MOUSE_REACH = 2, FINGER_REACH = 7;

await loadSheets();
const saved = kept();
let before = saved?.before;
let activeSource: { id: string; title: string; author: string } | null = null;
let communityCache: PublishedBuild[] | null = null;
const game = new Game();
game.gun.unlimited = saved?.unlimited ?? false;
// A finger can't aim at the dots of free mode.
if (matchMedia("(pointer: coarse)").matches) game.gun.mode = "primary";
let slots = DEFAULT_SLOTS.map((id, i) => recipeOf(saved?.slots?.[i] ?? id) ?? recipeOf(id)!);
/** The sandbox as it was left, while a lesson is on the floor */
let sandbox: { build: Build; site: Site | null; slots: Recipe[]; unlimited: boolean; mode: Mode } | null = null;

const canvas = document.querySelector<HTMLCanvasElement>("#map")!;
const page = document.querySelector<HTMLElement>("#page")!;
const view = new View(canvas, game);
const sounds = new Sounds(!saved?.muted);
game.onSound = (sound) => sounds.play(sound);
const layer = h("div", { className: "windows" });
layer.addEventListener("click", (e) => { if ((e.target as HTMLElement).closest("button, input[type=checkbox]")) sounds.play("click"); });
const windows = new Windows(layer);
const radial = new RadialMenu(page, pickRecipe);
const side = h("div", { className: "side" });
const flowPanel = new FlowPanel(game, look, () => lessons.fold(true));
const lessons: LessonPanel = new LessonPanel(game, saved?.done ?? [], openLesson, () => flowPanel.fold(true));
/** On a touch screen the preview stays where it was tapped until a second tap confirms it. */
let pinned: Aim | null = null;
let pointer: [number, number] = [window.innerWidth / 2, window.innerHeight / 2];

// --- Choosing what to hold ---

function pickRecipe(recipe: Recipe): void {
  // A piece from the menu goes into the slot in use, unless the bar already has it.
  if (recipe !== DECONSTRUCT && !slots.includes(recipe)) {
    const current = slots.indexOf(game.gun.recipe);
    slots[current >= 0 && game.tool === "rpld" ? current : slots.length - 1] = recipe;
  }
  game.choose(recipe);
  const text = recipe === DECONSTRUCT
    ? loc("rcd-component-change-mode", { device: "RPLD", mode: labelOf(recipe) })
    : loc("rcd-component-change-build-mode", { device: "RPLD", name: entities[recipe.prototype].name });
  notice(text);
}

function take(tool: Tool): void {
  if (tool === "container" && game.tool === "container") openContainer();
  game.tool = tool;
  pinned = null;
  game.edits++;
}

function switchMode(): void {
  game.gun.switchMode();
  sounds.play("beep");
  game.edits++;
}

function turnGhost(): void {
  game.gun.turns = (game.gun.turns + 3) % 4; // clockwise, like the game's middle click
  game.edits++;
}

function flipGhost(): void {
  game.gun.flip();
  game.edits++;
}

let noticeTimer = 0;
const noticeBox = h("div", { className: "notice", role: "status" });
function notice(text: string): void {
  noticeBox.textContent = text;
  noticeBox.classList.add("shown");
  clearTimeout(noticeTimer);
  noticeTimer = window.setTimeout(() => noticeBox.classList.remove("shown"), 2200);
}

// --- Lessons ---

function clearArea(): Clear {
  const [lesson, flow] = [lessons.root, flowPanel.root].map((e) => (e.hidden ? null : e.getBoundingClientRect()));
  const area = { left: 0, right: window.innerWidth, top: topBar.offsetHeight, bottom: window.innerHeight - dock.offsetHeight };
  if (window.innerWidth <= 720) return { ...area, top: Math.min(lesson?.bottom ?? area.top, area.top + 130), bottom: flow?.top ?? area.bottom };
  return { ...area, left: (lesson ?? flow)?.right ?? 0, right: area.right - (inspector.hidden ? 0 : 290) };
}

function look(x: number, y: number): void {
  view.lookAt(x, y, clearArea());
}

/** Puts a lesson on the floor and sets the sandbox aside, or brings the sandbox back. */
function openLesson(lesson: Lesson | null, build: object[] = lesson?.start ?? []): void {
  windows.closeAll();
  closeMenu();
  pinned = null;
  if (lesson) {
    activeSource = null;
    sandbox ??= { build: game.save(true), site: game.world.site, slots, unlimited: game.gun.unlimited, mode: game.gun.mode };
    slots = pieceIds(lesson).map((id) => recipeOf(id)!);
    game.gun.unlimited = true;
    game.gun.mode = lesson.free && !matchMedia("(pointer: coarse)").matches ? "free" : "primary";
    game.gun.turns = 0;
    game.world.setPowered(true);
    game.choose(slots[0]);
    game.load(build);
  } else if (sandbox) {
    ({ slots } = sandbox);
    game.gun.unlimited = sandbox.unlimited;
    game.gun.mode = sandbox.mode;
    game.load(sandbox.build.pieces, sandbox.site);
    sandbox = null;
    take("hand");
  }
  game.flow.focus = null;
  game.flow.inLesson = lesson !== null;
  flowPanel.show(lesson?.flow ?? false);
  flowPanel.fold(true);
  lessons.show(lesson);
  if (window.innerHeight <= 480) lessons.fold(true);
  view.zones = lesson?.zones ?? [];
  view.fit(clearArea());
  game.setSpeed(1);
}

const openMaps = (): void => windows.show("maps", "Maps", [560, 420], () => mapsWindow((build, name) => void loadBuild(build, name)));
const openLearn = (): void => windows.show("learn", "Learn", [420, 300], () => ({ body: lessons.list() }));

// --- Using it on the map ---

function act(aim: Aim): void {
  if (game.tool === "rpld") return game.build(aim.x, aim.y, game.gun.layerFor(aim.dx, aim.dy), view.under(aim)[0] ?? null);
  const target = view.near(aim);
  if (!target) {
    game.selected = null;
    return;
  }
  if (game.tool === "plunger") return game.usePlunger(target);
  if (game.tool === "screwdriver") return game.changeLayer(target);
  if (game.tool === "container" && game.useContainer(target)) return;
  open(target);
}

function examine(entity: Entity): void {
  game.selected = entity;
}

function open(entity: Entity): void {
  examine(entity);
  openMachine(windows, game, entity);
  if (isPhone() && hasWindow(entity)) view.showAbove(entity.x, entity.y);
}

function openMenu(aim: Aim, sx: number, sy: number): void {
  const items = view.under(aim);
  const puddle = game.world.puddles.at(aim.x, aim.y);
  closeMenu();
  if (!items.length && !puddle) return;
  const verb = (label: string, run: () => void) => button(label, () => { run(); closeMenu(); });
  const menu = h("div", { className: "menu" }, ...items.map((e) => h("div", { className: "entry" },
    h("b", {}, e.def.name + (e.isDuct && !e.manifold ? ` (${loc(`rcd-rpd-mode-${["primary", "secondary", "tertiary"][e.nodes[0].layer]}`)})` : "")),
    verb("Examine", () => examine(e)),
    hasWindow(e) && verb("Open", () => open(e)),
    e.hasLayer && h("div", { className: "row" }, ...LAYER_NAMES.map((name, layer) => layer !== e.nodes[0].layer && verb(name, () => game.changeLayer(e, layer)))),
    !e.isDuct && verb("Turn", () => game.rotate(e, -1)),
    e.def.comps.DumpableSolution && game.held.solution.volume > 0 && verb(loc("drain-component-empty-verb-inhand", { object: game.held.name }), () => game.dump(e)),
  )), puddle && h("div", { className: "entry" }, h("b", {}, `puddle (${units(puddle.solution.volume)}u)`), verb("Mop up", () => game.world.puddles.remove(puddle))));
  menu.id = "menu";
  page.append(menu);
  const box = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(4, Math.min(sx, window.innerWidth - box.width - 4))}px`;
  menu.style.top = `${Math.max(4, Math.min(sy, window.innerHeight - box.height - 4))}px`;
}
const closeMenu = (): void => document.querySelector("#menu")?.remove();

// --- Pointer: mouse like the game, fingers for phones ---

const fingers = new Map<number, [number, number]>();
let press: { sx: number; sy: number; moved: boolean; button: number; timer: number } | null = null;
let pinch = 0;

canvas.addEventListener("contextmenu", (e) => e.preventDefault());
// Without this, a tap that opens a window also clicks whatever the window puts under the finger.
canvas.addEventListener("touchend", (e) => e.preventDefault());
canvas.addEventListener("pointerdown", (e) => {
  closeMenu();
  if (isPhone()) lessons.fold(true);
  (document.activeElement as HTMLElement | null)?.blur?.();
  canvas.setPointerCapture(e.pointerId);
  pointer = [e.clientX, e.clientY];
  if (e.pointerType === "touch") {
    fingers.set(e.pointerId, pointer);
    if (press) clearTimeout(press.timer);
    press = null;
    if (fingers.size > 1) return void (pinch = spread());
    const timer = window.setTimeout(() => {
      if (press && !press.moved) openMenu(view.aimAt(...pointer, FINGER_REACH), ...pointer);
      press = null;
    }, LONG_PRESS);
    press = { sx: e.clientX, sy: e.clientY, moved: false, button: 0, timer };
    return;
  }
  if (e.button === 1) {
    e.preventDefault();
    if (game.tool === "rpld") e.ctrlKey ? flipGhost() : turnGhost();
    return;
  }
  const aim = view.aimAt(...pointer, MOUSE_REACH);
  if (e.button === 0 && e.shiftKey) return void (view.under(aim)[0] && examine(view.under(aim)[0]));
  if (e.button === 0 && game.tool === "rpld") return act(aim);
  press = { sx: e.clientX, sy: e.clientY, moved: false, button: e.button, timer: 0 };
});

const spread = (): number => {
  const [a, b] = [...fingers.values()];
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
};

canvas.addEventListener("pointermove", (e) => {
  const before = fingers.get(e.pointerId) ?? pointer;
  pointer = [e.clientX, e.clientY];
  if (fingers.has(e.pointerId)) fingers.set(e.pointerId, pointer);
  if (fingers.size > 1) {
    const now = spread();
    const [a, b] = [...fingers.values()];
    view.pan((e.clientX - before[0]) / fingers.size, (e.clientY - before[1]) / fingers.size);
    if (pinch > 0) view.zoom(now / pinch, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
    pinch = now;
    return;
  }
  if (!press) return;
  if (!press.moved && Math.hypot(e.clientX - press.sx, e.clientY - press.sy) < TAP_SLACK) return;
  if (!press.moved) view.pan(e.clientX - press.sx, e.clientY - press.sy);
  else view.pan(e.clientX - before[0], e.clientY - before[1]);
  press.moved = true;
  clearTimeout(press.timer);
});

function release(e: PointerEvent): void {
  const touch = fingers.delete(e.pointerId);
  const done = press;
  press = null;
  if (!done) return;
  clearTimeout(done.timer);
  if (done.moved || e.type === "pointercancel") return;
  const aim = view.aimAt(e.clientX, e.clientY, touch ? FINGER_REACH : MOUSE_REACH);
  if (done.button === 2) return openMenu(aim, e.clientX, e.clientY);
  if (!touch || game.tool !== "rpld") return act(aim);
  if (pinned?.x === aim.x && pinned.y === aim.y) confirmPin();
  else pinned = aim;
}
canvas.addEventListener("pointerup", release);
canvas.addEventListener("pointercancel", release);
canvas.addEventListener("wheel", (e) => {
  e.preventDefault();
  view.zoom(Math.exp(-e.deltaY * 0.0015), e.clientX, e.clientY);
}, { passive: false });
let hovering = false;
canvas.addEventListener("pointerenter", (e) => (hovering = e.pointerType !== "touch"));
canvas.addEventListener("pointerleave", () => (hovering = false));

function confirmPin(): void {
  if (pinned) act(pinned);
  pinned = null;
}

// --- Keyboard, with the game's keys ---

const held = new Set<string>();
window.addEventListener("keydown", (e) => {
  if ((e.target as HTMLElement).matches("input, select, textarea")) return;
  if (e.ctrlKey || e.metaKey) {
    if (e.code === "KeyZ") { e.preventDefault(); e.shiftKey ? game.redo() : game.undo(); }
    if (e.code === "KeyY") { e.preventDefault(); game.redo(); }
    return;
  }
  held.add(e.code);
  if (e.repeat) return;
  const digit = /^Digit([1-9])$/.exec(e.code);
  if (digit) return void (slots[Number(digit[1]) - 1] && game.choose(slots[Number(digit[1]) - 1]));
  const hovered = () => view.near(view.aimAt(...pointer, MOUSE_REACH));
  switch (e.code) {
    case "KeyZ": e.preventDefault(); return e.altKey ? switchMode() : openRadial(...pointer);
    case "KeyR": { const target = hovered(); return void (target && game.rotate(target, e.shiftKey ? 1 : -1)); }
    case "KeyE": { const target = hovered(); return void (target && open(target)); }
    case "Digit0": return game.choose(DECONSTRUCT);
    case "KeyX": return take("hand");
    case "KeyC": return take("container");
    case "KeyV": return take("plunger");
    case "KeyB": return take("screwdriver");
    case "KeyT": return switchMode();
    case "KeyF": return view.fit(clearArea());
    case "KeyQ": return toggleFlow();
    case "Space": if ((e.target as HTMLElement).matches("button")) return; e.preventDefault(); return game.setSpeed(game.speed ? 0 : 1);
    case "Escape":
      if (radial.isOpen) return radial.close();
      if (document.querySelector("#menu")) return closeMenu();
      if (windows.any) return windows.closeTop();
      return take("hand");
  }
});
window.addEventListener("keyup", (e) => held.delete(e.code));
window.addEventListener("blur", () => held.clear());

function walk(seconds: number): void {
  const on = (...codes: string[]) => (codes.some((c) => held.has(c)) ? 1 : 0);
  const step = seconds * 700;
  const dx = on("KeyA", "ArrowLeft") - on("KeyD", "ArrowRight");
  const dy = on("KeyW", "ArrowUp") - on("KeyS", "ArrowDown");
  if (dx || dy) view.pan(dx * step, dy * step);
}

// --- Bars and panels ---

function openRadial(x: number, y: number): void {
  closeMenu();
  radial.open(x, y);
}

const speedButtons = [[0, "Pause"], [1, "1×"], [4, "4×"], [16, "16×"]].map(([speed, label]) =>
  h("button", { type: "button", onclick: () => game.setSpeed(speed as number), data: { speed: String(speed) } }, String(label)));
const powerButton = button("Power on", () => { game.world.setPowered(!game.world.powered); game.edits++; });
const soundButton = button("Sound", toggleSound, sounds.on ? "pressed" : "");
function toggleSound(): void {
  sounds.on = !sounds.on;
  soundButton.classList.toggle("pressed", sounds.on);
}
const undoButton = button("Undo", () => game.undo());
const redoButton = button("Redo", () => game.redo());
/** Only there while something is on the floor */
const spillsButton = button("Clean spills", () => { game.world.puddles.clear(); game.edits++; });
spillsButton.className = "spills-button";
spillsButton.title = "Mop up every puddle";
function toggleFlow(): void {
  flowPanel.show(!game.flow.open);
  flowPanel.fold(false);
  if (game.flow.open) lessons.fold(true);
}
const flowButton = button("Flow", toggleFlow);
flowButton.className = "flow-button";
flowButton.title = "Follow every chemical and see what went wrong (Q)";
/** The recipe book this sandbox is a part of. */
const HOME = "../#/learn";
const topBar = h("nav", { className: "top" },
  h("strong", {}, "SS14 Plumbing"), h("a", { className: "home", href: HOME }, "Recipes"), h("div", { className: "group" }, ...speedButtons), powerButton,
  h("div", { className: "group undo" }, undoButton, redoButton),
  spillsButton, flowButton, button("Learn", openLearn), button("Maps", openMaps), button("Builds", () => openBuilds("community")), button("Publish", openPublish), soundButton, button("Help", openHelp), button("Menu", openMenuSheet, "more"));
/** The buttons that don't fit on top of a phone */
function openMenuSheet(): void {
  windows.show("menu", "Menu", [300, 100], () => ({
    body: h("div", { className: "stack" }, button("Back to the recipes", () => { location.href = HOME; }), button("Learn", openLearn), button("Maps", openMaps), button("Builds", () => openBuilds("community")),
      button("Publish build", openPublish), button("Turn the power on or off", () => powerButton.click()), button("Turn the sound on or off", toggleSound), button("Help", openHelp)),
  }));
}

const toolSlot = (tool: Tool, title: string, key: string, art?: HTMLElement) => h("button", {
  type: "button", className: "slot", title: `${title} (${key})`, ariaLabel: title, onclick: () => take(tool), data: { tool },
}, art, h("kbd", {}, key));
const hand = toolSlot("hand", "Empty hand", "X");
hand.classList.add("hand");
const containerSlot = toolSlot("container", "Container", "C");
const plunger = toolSlot("plunger", "Plunger", "V", picture(64, { name: "plunger/plunger" }));
const screwdriver = toolSlot("screwdriver", "Screwdriver", "B", picture(64, { name: "screwdriver/screwdriver", color: "#d05050" }, { name: "screwdriver/screwdriver-screwybits" }));
const pieces = h("div", { className: "pieces" });
const bar = h("div", { className: "bar" }, h("div", { className: "pieces" }, hand, containerSlot, plunger, screwdriver),
  h("button", { type: "button", className: "slot", title: "RPLD menu (Z)", ariaLabel: "RPLD menu", onclick: () => openRadial(window.innerWidth / 2, window.innerHeight / 2) },
    picture(64, { name: "rpld/icon" }), h("kbd", {}, "Z")), pieces);
const status = h("div", { className: "status" });
const dock = h("footer", { className: "dock" }, status, bar);
const inspector = h("aside", { className: "inspector", hidden: true });
side.append(lessons.root, flowPanel.root);
page.append(topBar, inspector, side, dock, noticeBox, layer);

/** What a hint asks for next in the bar: a tool, a slot, the layer or a turn. */
function wantedNow(): Tool | Recipe | "layer" | "turn" | null {
  const { hint } = lessons;
  if (!hint) return null;
  if (hint.tool) return hint.tool === "deconstruct" ? DECONSTRUCT : hint.tool;
  const { gun, tool } = game;
  const recipe = recipes.find((r) => r.prototype === hint.proto!.replace(/Alt\d$/, ""))!;
  if (tool !== "rpld" || gun.recipe !== recipe) return recipe;
  if (recipe.hasLayers && !hint.proto!.includes("Manifold") && gun.mode !== "free" && MODES.indexOf(gun.mode) !== layerOf(hint.proto!)) return "layer";
  return sameWay({ p: hint.proto!, r: hint.turns }, gun.turns) ? null : "turn";
}

function drawBar(): void {
  const wanted = wantedNow();
  const { gun, tool } = game;
  for (const b of speedButtons) b.classList.toggle("pressed", b.dataset.speed === String(game.speed));
  powerButton.textContent = game.world.powered ? "Power on" : "Power off";
  powerButton.classList.toggle("pressed", game.world.powered);
  powerButton.classList.toggle("danger", !game.world.powered);
  flowButton.classList.toggle("pressed", game.flow.open);
  undoButton.disabled = !game.canUndo;
  redoButton.disabled = !game.canRedo;
  for (const slot of [hand, containerSlot, plunger, screwdriver]) {
    slot.classList.toggle("active", slot.dataset.tool === tool);
    slot.classList.toggle("wanted", slot.dataset.tool === wanted);
  }
  containerSlot.replaceChildren(containerPicture(game, 64), h("kbd", {}, "C"));
  pieces.replaceChildren(...[...slots, DECONSTRUCT].map((recipe) => [recipe, recipe === DECONSTRUCT ? 0 : slots.indexOf(recipe) + 1] as const).map(([recipe, key]) => h("button", {
    type: "button", className: tool === "rpld" && gun.recipe === recipe ? "slot active" : recipe === wanted ? "slot wanted" : "slot",
    title: `${labelOf(recipe)} (${key})`, ariaLabel: labelOf(recipe),
    onclick: () => { pinned = null; game.choose(recipe); },
  }, icon(iconOf(recipe), recipe === DECONSTRUCT ? 64 : 128), h("kbd", {}, String(key)))));
  if (tool === "rpld") pieces.querySelector(".active")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  if (tool === "rpld") {
    const mode = button(loc("rcd-item-status-mode", { mode: loc(`rcd-rpd-mode-${gun.mode}`) }), switchMode);
    mode.title = "Change duct layer (T or Alt + Z)";
    const flip = button("Flip", flipGhost);
    flip.title = "Ctrl + middle click";
    const turn = button("Turn", turnGhost);
    turn.title = "Middle click";
    mode.classList.toggle("wanted", wanted === "layer");
    turn.classList.toggle("wanted", wanted === "turn");
    status.replaceChildren(
      h("span", { className: "name piece" }, labelOf(gun.recipe)),
      ...(gun.recipe.hasLayers ? [mode] : []), ...(gun.recipe === DECONSTRUCT ? [] : [turn]), ...(gun.recipe.mirrorPrototype ? [flip] : []),
      h("span", { className: gun.charges < 5 && !gun.unlimited ? "charges low" : "charges" }, gun.unlimited ? "∞ charges" : `${gun.charges}/${maxCharges} charges`),
      ...(gun.unlimited || gun.charges === maxCharges ? [] : [button("Refill", () => { gun.charges = maxCharges; game.edits++; })]),
      h("label", {}, h("input", { type: "checkbox", checked: gun.unlimited, onchange: (e) => { gun.unlimited = (e.target as HTMLInputElement).checked; game.edits++; } }), "Unlimited"),
    );
  } else if (tool === "container") {
    const { solution, name, transfer } = game.held;
    const amount = h("select", { ariaLabel: "Transfer amount", onchange: () => { game.held.transfer = fromInt(Number(amount.value)); } },
      ...TRANSFER_AMOUNTS.map((n) => h("option", { value: String(n), selected: fromInt(n) === transfer }, `Transfer ${n}u`)));
    status.replaceChildren(h("span", { className: "name" }, `${name} ${units(solution.volume)}/${units(solution.maxVolume)}u`), amount, button("Fill or change", openContainer));
  } else {
    status.replaceChildren(h("span", { className: "name" }, tool === "hand" ? "Empty hand: select a machine to open it" : tool === "plunger" ? "Plunger: empties a machine onto the floor" : "Screwdriver: moves a built duct to the next layer"));
  }
}

function drawInspector(): void {
  const entity = game.selected;
  inspector.hidden = !entity;
  if (!entity) return;
  const notes = explain(entity, game.world);
  const solutions = [...entity.solutions];
  const state = JSON.stringify([entity.id, entity.turns, notes, solutions.map(([, s]) => [s.contents, s.volume ? s.temperature.toFixed(1) : 0])]);
  refresh(inspector, state, () => [
    h("header", {}, h("b", {}, entity.def.name), h("button", { type: "button", className: "close", title: "Close", ariaLabel: "Close details", onclick: () => { game.selected = null; } })),
    h("p", { className: "muted" }, describe(entity)),
    ...notes.map((n) => h("p", { className: `note ${n.kind}` }, n.text)),
    ...solutions.map(([name, s]) => h("div", { className: "solution" },
      h("div", { className: "line" }, h("span", { className: "grow" }, name), `${units(s.volume)}/${units(s.maxVolume)}u${s.volume ? ` at ${s.temperature.toFixed(1)} K` : ""}`),
      h("div", { className: "progress thin" }, ...s.contents.map((q) => h("div", { style: `width:${(q.amount / s.maxVolume) * 100}%;background:${reagents[q.id].color}` }))),
      ...s.contents.map((q) => h("div", { className: "line" }, h("i", { className: "chip", style: `background:${reagents[q.id].color}` }), h("span", { className: "grow" }, reagents[q.id].name), `${units(q.amount)}u`)))),
    h("div", { className: "row" }, hasWindow(entity) && button("Open", () => open(entity)),
      !entity.isDuct && button("Turn", () => game.rotate(entity, -1))),
  ]);
}

function openContainer(): void {
  windows.show("container", "Container in hand", [340, 360], () => {
    const kinds = h("div", { className: "kinds" });
    const contents = h("div", { className: "list tall" });
    const amount = h("input", { type: "text", className: "short", value: "60", inputMode: "decimal", ariaLabel: "Amount" });
    const add = (): void => {
      const id = findReagent(picker.input.value);
      const quantity = parseInt(amount.value, 10);
      if (!id) return notice(loc("plumbing-reactor-invalid-reagent", { reagent: picker.input.value }));
      if (!(quantity > 0)) return;
      if (game.held.solution.available <= 0) return notice(`The ${game.held.name} is full!`);
      game.fillHeld(id, quantity);
      picker.clear();
    };
    const picker = reagentPicker(add);
    return {
      update: () => {
        const { solution } = game.held;
        refresh(kinds, game.container.id, () => CONTAINERS.map((c) => h("button", {
          type: "button", className: c === game.container ? "pressed" : "", onclick: () => game.hold(c),
        }, picture(40, { name: c.empty }), h("span", {}, `${c.name} ${c.units}u`))));
        refresh(contents, JSON.stringify(solution.contents), () => solution.contents.length
          ? solution.contents.map((q) => h("div", { className: "line" }, h("i", { className: "chip", style: `background:${reagents[q.id].color}` }), h("span", { className: "grow" }, reagents[q.id].name), `${units(q.amount)}u`))
          : [h("div", { className: "muted" }, "Empty")]);
      },
      body: h("div", { className: "stack" }, kinds, h("h3", {}, "Add Reagent"),
        h("div", { className: "row" }, picker.input, amount, button("Add", add)), picker.list, contents,
        button("Empty it", () => { game.held.solution.clear(); game.edits++; })),
    };
  });
}

function copyText(text: string, input: HTMLInputElement, okMessage: string): void {
  navigator.clipboard.writeText(text).then(
    () => notice(okMessage),
    () => {
      input.hidden = false;
      input.value = text;
      input.select();
    },
  );
}

async function loadBuild(build: Build, name: string, source: { id: string; title: string; author: string } | null = null): Promise<void> {
  let site;
  try {
    site = await siteOf(build);
  } catch {
    return notice("Couldn't load the station that build stands on. Check your connection.");
  }
  openLesson(null);
  const old = game.save();
  if (old.pieces.length) before = old;
  game.load(build.pieces, site);
  activeSource = source;
  view.fit(clearArea());
  take("hand");
  notice(`${name} loaded`);
}

function openPublish(): void {
  const build = game.save();
  const clean = build.pieces;
  if (!clean.length) return notice("Build something on the floor first.");
  windows.close("publish");
  const summary = summarize(clean);
  const defaultTitle = summary.makes.slice(0, 4).map((id) => reagents[id]?.name ?? id).join(", ").slice(0, 80);
  const source = activeSource;

  windows.show("publish", "Publish build", [440, 320], () => {
    const titleInput = h("input", { type: "text", maxLength: 80, value: defaultTitle, placeholder: "e.g. Bicaridine & Dermaline" });
    const authorInput = h("input", { type: "text", maxLength: 40, value: savedAuthor(), placeholder: "Your name or handle" });
    const noteInput = h("textarea", { rows: 3, maxLength: 500, placeholder: "Optional tips, where to place it, how to run it…" });
    const creditCheck = h("input", { type: "checkbox", checked: true });
    const errorBox = h("div", { className: "error-text", hidden: true });
    const container = h("div", { className: "stack" });

    const submit = button("Publish for everyone", () => void doPublish(), "pressed");
    async function doPublish(): Promise<void> {
      const title = titleInput.value.trim();
      if (!title) {
        errorBox.textContent = "Give your build a title.";
        errorBox.hidden = false;
        return titleInput.focus();
      }
      errorBox.hidden = true;
      submit.disabled = true;
      submit.textContent = "Publishing…";
      try {
        const author = authorInput.value.trim();
        const encoded = await encode(build);
        const created = await publishBuild({
          title,
          author,
          note: noteInput.value.trim(),
          parentId: source && creditCheck.checked ? source.id : null,
          parentTitle: source && creditCheck.checked ? source.title : null,
          encoded,
          summary,
        });
        if (author) keepAuthor(author);
        communityCache = [created, ...(communityCache ?? []).filter((b) => b.id !== created.id)];
        activeSource = { id: created.id, title: created.title, author: created.author };
        const permalink = `${location.origin}${location.pathname}#s=${created.id}`;
        const linkInput = h("input", { type: "text", readOnly: true, value: permalink, ariaLabel: "Link to published build" });
        container.replaceChildren(
          h("h3", {}, "Published!"),
          h("p", {}, h("b", {}, created.title), ` by ${created.author}`),
          renderMetaRow(created.summary),
          linkInput,
          h("div", { className: "row" },
            button("Copy link", () => copyText(permalink, linkInput, "Permalink copied.")),
            button("Open Community log", () => { windows.close("publish"); openBuilds("community"); }),
          ),
        );
        notice(`Published "${created.title}"`);
      } catch (err) {
        errorBox.textContent = err instanceof Error ? err.message : "Could not publish. Try again.";
        errorBox.hidden = false;
        submit.disabled = false;
        submit.textContent = "Publish for everyone";
      }
    }

    container.append(
      h("div", { className: "build-card" },
        renderMetaRow(summary),
        renderSummaryChips(summary),
        summary.inputs.length > 0 && h("div", { className: "stack tight" },
          h("span", { className: "muted" }, "Bring by hand"),
          h("div", { className: "pills-row" }, ...summary.inputs.map(([id, amt]) => reagentChip(id, ` ${amt}u`))),
        ),
        renderPartsBreakdown(summary),
      ),
      ...(source ? [h("label", { className: "muted" }, creditCheck, `Credit original: "${source.title}" by ${source.author}`)] : []),
      h("div", { className: "stack tight" }, h("span", { className: "field-label" }, "Title"), titleInput),
      h("div", { className: "stack tight" }, h("span", { className: "field-label" }, "Signed by"), authorInput),
      h("div", { className: "stack tight" }, h("span", { className: "field-label" }, "Notes"), noteInput),
      errorBox,
      h("div", { className: "row" }, submit, h("span", { className: "muted" }, "Saved publicly in the Community log.")),
    );
    return { body: container };
  });
}

type BuildsTab = "community" | "examples" | "current";
let buildsTabSetter: ((tab: BuildsTab) => void) | null = null;

function openBuilds(initialTab: BuildsTab = "community"): void {
  if (windows.any && buildsTabSetter) {
    const existing = document.querySelector(".window");
    if (existing && [...document.querySelectorAll(".window > header span")].some((s) => s.textContent === "Builds")) {
      buildsTabSetter(initialTab);
      windows.show("builds", "Builds", [480, 360], () => ({ body: h("div") }));
      return;
    }
  }
  windows.show("builds", "Builds", [480, 360], () => {
    let tab: BuildsTab = initialTab;
    let query = "";
    let loading = false;
    let error = "";
    const tabButtons = {
      community: button("Community", () => setTab("community")),
      examples: button("Examples", () => setTab("examples")),
      current: button("Current build", () => setTab("current")),
    };
    const content = h("div", { className: "stack" });
    const shared = h("input", { type: "text", hidden: true, readOnly: true, ariaLabel: "Link to this build" });

    const setTab = (next: BuildsTab) => {
      tab = next;
      draw();
      if (tab === "community" && !communityCache && !loading) void refreshCommunity();
    };
    buildsTabSetter = setTab;

    async function refreshCommunity(): Promise<void> {
      loading = true;
      error = "";
      draw();
      try {
        communityCache = await listBuilds();
      } catch (err) {
        error = err instanceof Error ? err.message : "Could not load community builds.";
      } finally {
        loading = false;
        if (tab === "community") draw();
      }
    }

    function buildCard(b: PublishedBuild): HTMLElement {
      const link = `${location.origin}${location.pathname}#s=${b.id}`;
      return h("div", { className: "build-card" },
        h("div", { className: "row" },
          h("b", { className: "grow" }, b.title),
          h("span", { className: "muted" }, formatWhen(b.at)),
        ),
        h("div", { className: "muted" }, `by ${b.author}`, b.parentTitle ? ` · Remix of ${b.parentTitle}` : ""),
        renderSummaryChips(b.summary),
        renderMetaRow(b.summary),
        b.note && h("p", {}, b.note),
        renderPartsBreakdown(b.summary),
        h("div", { className: "row" },
          button("Load", async () => {
            try {
              const build = await decode(b.encoded);
              await loadBuild(build, b.title, { id: b.id, title: b.title, author: b.author });
            } catch {
              notice("That build's data is damaged.");
            }
          }),
          button("Copy link", () => copyText(link, shared, "Permalink copied.")),
        ),
      );
    }

    function drawCommunityList(listBox: HTMLElement): void {
      if (loading) return listBox.replaceChildren(h("p", { className: "muted" }, "Loading community builds…"));
      if (error) return listBox.replaceChildren(h("p", { className: "error-text" }, error));
      const all = communityCache ?? [];
      if (!all.length) return listBox.replaceChildren(h("p", { className: "muted" }, "No community builds yet. Build something and hit Publish!"));
      const q = query.trim().toLowerCase();
      const filtered = q
        ? all.filter((b) => [
          b.title, b.author, b.note, b.parentTitle ?? "",
          ...b.summary.makes.map((id) => `${id} ${reagents[id]?.name ?? ""}`),
        ].join(" ").toLowerCase().includes(q))
        : all;
      if (!filtered.length) return listBox.replaceChildren(h("p", { className: "muted" }, `Nothing matches "${query.trim()}".`));
      listBox.replaceChildren(...filtered.map(buildCard));
    }

    function draw(): void {
      for (const [k, btn] of Object.entries(tabButtons)) btn.classList.toggle("pressed", k === tab);
      if (tab === "community") {
        const listBox = h("div", { className: "stack" });
        const search = h("input", {
          type: "text", className: "grow", value: query,
          placeholder: "Filter by name, chemical, author…",
          oninput: () => { query = search.value; drawCommunityList(listBox); },
        });
        drawCommunityList(listBox);
        content.replaceChildren(
          h("div", { className: "row" },
            search,
            button("Refresh", () => void refreshCommunity()),
            button("Publish yours", openPublish),
          ),
          shared,
          listBox,
        );
      } else if (tab === "examples") {
        content.replaceChildren(...EXAMPLES.map((e) => {
          const sum = summarize(e.build, 60);
          return h("div", { className: "build-card" },
            h("div", { className: "row" },
              h("b", { className: "grow" }, e.name),
              button("Load", () => void loadBuild({ pieces: e.build }, e.name)),
            ),
            h("div", { className: "muted" }, e.note),
            renderMetaRow(sum),
            h("div", { className: "muted" }, "By ", e.link ? h("a", { href: e.link, target: "_blank", rel: "noopener" }, e.author) : e.author),
          );
        }));
      } else {
        const build = game.save();
        const clean = build.pieces;
        const sum = summarize(clean);
        const copy = async () => {
          const link = `${location.origin}${location.pathname}#b=${await encode(build)}`;
          copyText(link, shared, "Link copied. It carries the whole build.");
        };
        const clear = button("Clear everything", () => {
          if (clear.dataset.sure) return void loadBuild({ ...build, pieces: [] }, "Empty floor");
          clear.dataset.sure = "1";
          clear.textContent = "Click again to clear";
        }, "danger");
        content.replaceChildren(
          clean.length
            ? h("div", { className: "build-card" },
              renderMetaRow(sum),
              renderSummaryChips(sum),
              renderPartsBreakdown(sum, true),
            )
            : h("p", { className: "muted" }, "The floor is empty."),
          activeSource ? h("div", { className: "muted" }, `Based on "${activeSource.title}" by ${activeSource.author}.`) : "",
          h("div", { className: "row" },
            button("Publish for everyone", openPublish, "pressed"),
            button("Copy link to this build", () => void copy()),
            clear,
          ),
          shared,
          before?.pieces.length ? button("Get back my previous build", () => void loadBuild(before!, "Your previous build")) : "",
        );
      }
    }

    draw();
    if (tab === "community" && !communityCache) void refreshCommunity();
    return {
      body: h("div", { className: "stack" },
        h("div", { className: "win-tabs" }, tabButtons.community, tabButtons.examples, tabButtons.current),
        content,
      ),
    };
  });
}

function openHelp(): void {
  const keys: [string, string][] = isPhone() ? [
    ["One finger", "Move the camera"], ["Two fingers", "Zoom"], ["Tap", "Preview the piece; tap again to place it"],
    ["Hold", "List everything on a tile"], ["RPLD icon", "All pieces, in the game's radial menu"],
  ] : [
    ["Left click", "Place the piece, or use what you hold"], ["Middle click", "Turn the piece in hand"], ["Ctrl + middle click", "Flip it (filter only)"],
    ["Z", "RPLD radial menu"], ["T or Alt + Z", "Duct layer: Primary, Secondary, Tertiary, Free"], ["R / Shift + R", "Turn the machine under the pointer"],
    ["E", "Open the machine under the pointer"], ["Shift + click", "Examine"], ["Right click", "List everything on a tile"],
    ["1 to 9, 0", "Pieces in the bar, deconstruct"], ["X, C, V, B", "Empty hand, container, plunger, screwdriver"],
    ["W A S D, right drag", "Move the camera"], ["Wheel", "Zoom"], ["F", "Show the whole build"], ["Q", "Follow the flow"], ["Space", "Pause"], ["Ctrl + Z, Ctrl + Y", "Undo, redo"],
  ];
  windows.show("help", "How it works", [460, 300], () => ({
    body: h("div", { className: "stack" },
      h("p", {}, "Machines pull; ducts carry. A red side takes reagents in, a blue side gives them out. Join a blue side to a red one and the machine pulls 20u about every two seconds."),
      h("p", {}, "Press Flow to watch every chemical on its way and see what is wrong with a build. A duct never holds anything in the game: the drops are slowed down so you can follow them."),
      h("p", {}, "Changing what a synthesizer or filter handles doesn't empty it. What it already held stays inside and blocks it, until you empty it with the plunger or press Run again in a lesson."),
      h("p", {}, "Each side of a machine joins the oldest piece on the tile next to it. If a duct has to run under a machine, place the duct first."),
      h("p", {}, "Clean spills, on top, mops up every puddle. In a round, a plumbing drain soaks up the puddles within 2.5 tiles. It is in the RPLD menu."),
      h("dl", {}, ...keys.flatMap(([key, what]) => [h("dt", {}, key), h("dd", {}, what)])),
      h("hr"), h("h3", {}, "Different from a round"),
      h("p", {}, "You reach everything from anywhere, containers fill for free, deconstructing is instant instead of taking two seconds and takes away the furniture of a station too, the screwdriver is instant instead of taking one, and one switch powers every machine. Explosions, smoke and gas are only announced."),
      h("p", { className: "muted" }, `Rules from Starlight ${source.commit.slice(0, 7)}, ${source.date}. `, h("a", { href: "credits.html" }, "Credits and licences"))),
  }));
}

// --- Start ---

async function start(): Promise<void> {
  const link = /^#b=(.+)$/.exec(location.hash);
  const sharedId = /^#s=([a-z0-9]{6,16})$/.exec(location.hash);
  const wantsCommunity = location.hash === "#community";
  let build = saved?.build;
  let loadedNotice = "";
  if (sharedId) {
    try {
      const found = await getBuild(sharedId[1]);
      build = await decode(found.encoded);
      activeSource = { id: found.id, title: found.title, author: found.author };
      loadedNotice = `Loaded ${found.title} by ${found.author}`;
    } catch {
      loadedNotice = "Could not load that community build.";
    }
    if (build !== saved?.build && saved?.build?.pieces.length) before = saved.build;
  } else if (link) {
    try {
      build = await decode(link[1]);
    } catch {
      notice("That link is damaged, so nothing was loaded from it.");
    }
    if (build !== saved?.build && saved?.build?.pieces.length) before = saved.build;
  }
  const asked = LESSONS.find((l) => `#l=${l.id}` === location.hash);
  if (location.hash) history.replaceState(null, "", location.pathname);
  try {
    build ??= { pieces: EXAMPLES[1].build };
    game.load(build.pieces, await siteOf(build));
  } catch {
    before = build;
    game.load([]);
    notice("That build didn't load. It is still in Builds, under Current build.");
  }
  view.fit(clearArea());
  const lesson = !link && !sharedId && !wantsCommunity && LESSONS.find((l) => l.id === saved?.lesson?.id);
  if (asked && asked !== lesson) openLesson(asked);
  else if (lesson) openLesson(lesson, saved!.lesson!.build);
  if (loadedNotice) notice(loadedNotice);
  if (wantsCommunity) openBuilds("community");
  else if (!saved && !link && !sharedId && !asked) openLearn();
}
await start();

let drawn = -1;
let sinceUpdate = 0;
let sinceSave = 0;
let last = performance.now();
function frame(time: number): void {
  const seconds = Math.min((time - last) / 1000, 0.25);
  last = time;
  walk(seconds);
  game.advance(seconds);
  view.pinned = pinned !== null;
  view.aim = pinned ?? (hovering && !radial.isOpen && !press?.moved ? view.aimAt(...pointer, MOUSE_REACH) : null);
  canvas.style.cursor = press?.moved ? "grabbing" : game.tool === "rpld" ? "crosshair" : "default";
  view.draw();
  sinceUpdate += seconds;
  sinceSave += seconds;
  if (drawn !== game.edits) {
    drawn = game.edits;
    drawBar();
    sinceUpdate = 1;
  }
  if (sinceUpdate > 0.2) {
    sinceUpdate = 0;
    spillsButton.hidden = !game.world.puddles.list.length;
    windows.update();
    lessons.update();
    flowPanel.update();
    view.marks = game.flow.open ? flowPanel.problems : [];
    view.hint = lessons.hint;
    drawInspector();
  }
  if (sinceSave > 5) {
    sinceSave = 0;
    save();
  }
  requestAnimationFrame(frame);
}
function save(): void {
  const now = { build: game.save(true), slots, unlimited: game.gun.unlimited };
  const { build, slots: bar, unlimited } = sandbox ?? now;
  keep({ build, before, slots: bar.map((r) => r.id), unlimited, muted: !sounds.on, done: [...lessons.done], ...(lessons.lesson && { lesson: { id: lessons.lesson.id, build: now.build.pieces } }) });
}
document.addEventListener("visibilitychange", () => document.hidden && save());
requestAnimationFrame(frame);
document.querySelector("#loading")?.remove();
