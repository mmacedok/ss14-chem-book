/** The machines' own windows, control by control like the game's. */
import { entities, gases, loc, reagents } from "../engine/data.ts";
import type { Entity, Pill } from "../engine/entity.ts";
import { fromFloat, fromInt, toFloat } from "../engine/fixed.ts";
import { condensedPerSecond, PIPE_MOLES } from "../engine/machines.ts";
import { button, h, refresh, units } from "./dom.ts";
import { grinderWindow, hotplateWindow, masterWindow, mixerWindow, reagentDispenserWindow, reclaimerWindow, vesselPicture, vesselWindow } from "./bench-windows.ts";
import { leftovers } from "./explain.ts";
import type { Game } from "./game.ts";
import { picture } from "./sheet.ts";
import type { Content, Windows } from "./windows.ts";

const DISPENSE_AMOUNTS = [1, 5, 10, 15, 20, 30, 40, 60, 120];
const SPAWN_TEMPERATURE = 293.15;
const byId = Object.keys(reagents);

const row = (...children: (Node | string)[]) => h("div", { className: "row" }, ...children);
const divider = () => h("hr");
const heading = (text: string) => h("h3", {}, text);
const focused = (input: HTMLInputElement) => document.activeElement === input;

function input(placeholder: string, onEnter: () => void, className = "", numeric = false): HTMLInputElement {
  return h("input", {
    type: "text", placeholder, className, autocomplete: "off", spellcheck: false, ariaLabel: placeholder,
    inputMode: numeric ? "decimal" : "text",
    onkeydown: (e) => { if (e.key === "Enter") onEnter(); },
  });
}

/** The Set beside a field. The field keeps the focus while it is pressed, or the next refresh would put the old value back first. */
function setButton(set: () => void): HTMLButtonElement {
  const it = button(loc("plumbing-pill-press-set"), set);
  it.addEventListener("mousedown", (e) => e.preventDefault());
  return it;
}

function statusRow(label: string, on: () => boolean, set: (on: boolean) => void): { row: HTMLElement; update: () => void } {
  const toggle = button("", () => { set(!on()); update(); }, "toggle");
  const update = () => {
    toggle.textContent = loc(on() ? "plumbing-reactor-enabled" : "plumbing-reactor-disabled");
    toggle.classList.toggle("pressed", on());
  };
  return { row: row(label, toggle), update };
}

/** A reagent box that suggests ids while you type, shortest first. */
export function reagentPicker(onEnter: () => void): { input: HTMLInputElement; list: HTMLElement; clear: () => void } {
  const list = h("div", { className: "list suggestions", hidden: true });
  const field = input(loc("plumbing-reactor-reagent-id"), onEnter, "grow");
  field.addEventListener("input", () => {
    const text = field.value.trim().toLowerCase();
    const found = text ? byId.filter((id) => id.toLowerCase().includes(text)).sort((a, b) => a.length - b.length) : [];
    list.hidden = !found.length;
    list.replaceChildren(...found.slice(0, 60).map((id) => h("button", {
      type: "button", className: "item", textContent: id,
      onclick: () => { field.value = id; list.hidden = true; field.focus(); },
    })));
  });
  return { input: field, list, clear: () => { field.value = ""; list.hidden = true; } };
}

/** Finds the reagent someone typed, whatever the capitals. */
export const findReagent = (text: string): string | undefined =>
  reagents[text.trim()] ? text.trim() : byId.find((id) => id.toLowerCase() === text.trim().toLowerCase());

/** A list where one line can be selected and removed. */
function pickList(remove: (id: string) => void): { list: HTMLElement; button: HTMLButtonElement; update: (lines: [string, string][]) => void } {
  let selected: string | null = null;
  const list = h("div", { className: "list tall" });
  const remover = button(loc("plumbing-reactor-remove-selected"), () => { if (selected) remove(selected); selected = null; });
  const update = (lines: [string, string][]) => {
    if (!lines.some(([id]) => id === selected)) selected = null;
    remover.disabled = selected === null;
    refresh(list, JSON.stringify([lines, selected]), () => lines.map(([id, text]) => h("button", {
      type: "button", className: id === selected ? "item selected" : "item", textContent: text,
      onclick: () => { selected = id; update(lines); },
    })));
  };
  return { list, button: remover, update };
}

function filterWindow(game: Game, entity: Entity): Content {
  const filter = (entity.filter ?? entity.inline)!;
  const status = statusRow(loc("plumbing-filter-status"), () => filter.enabled, (on) => game.world.setFilterEnabled(entity, on));
  const warn = (text: string) => game.say(entity.x, entity.y, text);
  const add = () => {
    const typed = picker.input.value.trim();
    if (!typed) return;
    const id = findReagent(typed);
    if (!id) return warn(loc("plumbing-filter-invalid-reagent", { reagent: typed }));
    if (!game.world.addFilterReagent(entity, id)) return warn(loc("plumbing-filter-max-reagents", { count: 10 }));
    picker.clear();
    update();
  };
  const picker = reagentPicker(add);
  const chosen = pickList((id) => { filter.reagents.delete(id); update(); });
  const update = () => {
    status.update();
    chosen.update([...filter.reagents].map((id) => [id, id]));
  };
  return {
    update,
    body: h("div", { className: "stack" },
      status.row, divider(), heading(loc("plumbing-filter-add-reagent")),
      row(picker.input, button(loc("plumbing-filter-add"), add)), picker.list, divider(),
      row(heading(loc("plumbing-filter-filtered")), button(loc("plumbing-filter-clear"), () => { filter.reagents.clear(); update(); })),
      chosen.list, chosen.button),
  };
}

function reactorWindow(game: Game, entity: Entity): Content {
  const reactor = entity.reactor!;
  const buffer = entity.solution("buffer");
  const status = statusRow(loc("plumbing-reactor-status"), () => reactor.enabled, (on) => game.world.setReactorEnabled(entity, on));
  const setTemperature = (kelvin: number) => {
    if (kelvin >= 0) game.world.setReactorTemperature(entity, kelvin);
    temperature.blur();
    update();
  };
  const temperature = input("293.15", () => setTemperature(parseFloat(temperature.value)), "short", true);
  const current = h("span", { className: "grow" });
  const add = () => {
    const typed = picker.input.value.trim();
    const amount = parseFloat(quantity.value.replace(",", "."));
    if (!typed || !(amount > 0)) return;
    const id = findReagent(typed);
    if (!id) return game.say(entity.x, entity.y, loc("plumbing-reactor-invalid-reagent", { reagent: typed }));
    game.world.setReactorTarget(entity, id, fromFloat(amount));
    picker.clear();
    quantity.value = "";
    update();
  };
  const picker = reagentPicker(() => quantity.focus());
  const quantity = input(loc("plumbing-reactor-quantity"), add, "short", true);
  const targets = pickList((id) => { reactor.targets.delete(id); update(); });
  const update = () => {
    status.update();
    if (!focused(temperature)) temperature.value = reactor.temperature.toFixed(1);
    current.textContent = `(${buffer.temperature.toFixed(1)} K)`;
    const wanted = new Map([...reactor.targets]);
    targets.update([
      ...[...wanted].map(([id, target]): [string, string] => [id, `${id}: ${units(buffer.amountOf(id))}u / ${units(target)}u`]),
      ...buffer.contents.filter((q) => !wanted.has(q.id)).map((q): [string, string] => [q.id, `${q.id}: ${units(q.amount)}u / 0u`]),
    ]);
  };
  return {
    update,
    body: h("div", { className: "stack" },
      status.row,
      row(loc("plumbing-reactor-temperature"), temperature, current,
        setButton(() => setTemperature(parseFloat(temperature.value))),
        button(loc("plumbing-reactor-reset"), () => setTemperature(SPAWN_TEMPERATURE))),
      divider(), heading(loc("plumbing-reactor-add-reagent")),
      row(picker.input, quantity, button(loc("plumbing-reactor-add"), add)), picker.list, divider(),
      row(heading(loc("plumbing-reactor-targets")), button(loc("plumbing-reactor-clear"), () => {
        for (const [id] of [...reactor.targets]) reactor.targets.delete(id);
        update();
      })),
      targets.list, targets.button),
  };
}

function synthesizerWindow(game: Game, entity: Entity): Content {
  const synth = entity.synth!;
  const status = statusRow(loc("plumbing-synthesizer-status"), () => synth.enabled, (on) => { synth.enabled = on; });
  const battery = h("div", { className: "progress" }, h("div"));
  const select = h("select", {
    className: "wide", ariaLabel: loc("plumbing-synthesizer-select-reagent"),
    onchange: () => { synth.selected = select.value || null; },
  }, h("option", { value: "" }, loc("plumbing-synthesizer-none")),
    ...Object.keys(synth.costs).sort().map((id) => h("option", { value: id }, `${id} (${synth.costs[id].toFixed(1)}W/u)`)));
  return {
    update: () => {
      status.update();
      (battery.firstElementChild as HTMLElement).style.width = `${(game.world.batteryCharge(synth) / synth.battery.max) * 100}%`;
      if (document.activeElement !== select) select.value = synth.selected ?? "";
    },
    body: h("div", { className: "stack" }, status.row, row(loc("plumbing-synthesizer-battery"), battery), divider(),
      heading(loc("plumbing-synthesizer-select-reagent")), select),
  };
}

/** The game's condenser has no window: it is fed by an atmos pipe. This one stands in for that pipe. */
function condenserWindow(game: Game, entity: Entity): Content {
  const condenser = entity.condenser!;
  const tank = entity.solution("tank");
  const status = statusRow("Power", () => condenser.enabled, (on) => { condenser.enabled = on; });
  const select = h("select", {
    className: "wide", ariaLabel: "Gas in the pipe",
    onchange: () => { condenser.gas = select.value || null; game.edits++; },
  }, h("option", { value: "" }, "None"),
    ...Object.entries(gases).sort(([, a], [, b]) => reagents[a.reagent].name.localeCompare(reagents[b.reagent].name)).map(([gas, { reagent }]) => h("option", { value: gas }, `${reagents[reagent].name} (${condensedPerSecond(entity, gas).toFixed(2)}u/s)`)));
  const held = h("div");
  return {
    update: () => {
      status.update();
      if (document.activeElement !== select) select.value = condenser.gas ?? "";
      const contents = tank.contents.map((q) => `${reagents[q.id].name} ${units(q.amount)}u`).join(", ");
      held.textContent = `${units(tank.volume)}/${units(tank.maxVolume)}u${contents && `: ${contents}`}`;
    },
    body: h("div", { className: "stack" }, status.row, divider(), heading("Gas in the pipe"), select,
      h("div", { className: "muted" }, `The sandbox has no atmos: the pipe holds ${PIPE_MOLES} mol of the gas and never runs out.`), divider(), held),
  };
}

/** The game writes the label after the name, in brackets. */
const pillName = ({ patch, label }: Pill): string => (patch ? "patch" : "pill") + (label ? ` (${label})` : "");

function pressWindow(game: Game, entity: Entity): Content {
  const press = entity.press!;
  const status = statusRow(loc("plumbing-pill-press-status"), () => press.enabled, (on) => { press.enabled = on; });
  const mode = h("select", { className: "grow", ariaLabel: loc("plumbing-pill-press-output-mode"), onchange: () => { press.patches = mode.value === "1"; update(); } },
    h("option", { value: "0" }, loc("plumbing-pill-press-mode-pill")), h("option", { value: "1" }, loc("plumbing-pill-press-mode-patch")));
  const setDosage = () => {
    const value = parseInt(dosage.value, 10);
    if (value >= 0) press.dosage = Math.min(Math.max(value, 1), 20);
    dosage.blur();
    update();
  };
  const dosage = input("10", setDosage, "grow", true);
  const setLabel = () => { press.label = label.value.slice(0, 50); label.blur(); };
  const label = input("", setLabel, "grow");
  label.maxLength = 50;
  const pills = Array.from({ length: 20 }, (_, i) => h("button", {
    type: "button", className: "pill", title: `Pill ${i + 1}`, onclick: () => { press.pillType = i; update(); },
  }, picture(32, { name: `pills/pill${i + 1}` })));
  const pillBox = h("div", { className: "stack tight" }, heading(loc("plumbing-pill-press-pill-type")), h("div", { className: "pills" }, ...pills));
  const mixing = h("input", { type: "checkbox", onchange: () => { press.mixing = mixing.checked; update(); } });
  let edited: "east" | "west" = "west";
  const ratio = (side: "east" | "west") => {
    const field = input("50", () => setRatio(), "short", true);
    field.addEventListener("input", () => {
      const value = parseFloat(field.value);
      if (Number.isNaN(value)) return;
      edited = side;
      const other = side === "east" ? west : east;
      other.value = String(Math.trunc(100 - Math.min(Math.max(value, 0), 100)));
      ratioSet.disabled = false;
    });
    return field;
  };
  const east = ratio("east"), west = ratio("west");
  east.value = west.value = "50";
  const setRatio = () => {
    game.world.setMixRatio(entity, edited, parseFloat((edited === "east" ? east : west).value) || 0);
    ratioSet.disabled = true;
    update();
  };
  const ratioSet = button(loc("plumbing-pill-press-set"), setRatio);
  const mixBox = row(loc("plumbing-pill-press-west-ratio"), west, "%", loc("plumbing-pill-press-east-ratio"), east, "%", ratioSet);
  if (press.east + press.west > 0) [east.value, west.value] = [String(press.east), String(press.west)];
  const tray = h("div", { className: "stack tight" });
  const update = () => {
    status.update();
    mode.value = press.patches ? "1" : "0";
    if (!focused(dosage)) dosage.value = String(press.dosage);
    if (!focused(label)) label.value = press.label;
    pillBox.hidden = press.patches;
    pills.forEach((p, i) => p.classList.toggle("pressed", i === press.pillType));
    mixing.checked = press.mixing;
    mixBox.hidden = !press.mixing;
    refresh(tray, String(press.made.length), () => press.made.length ? [
      divider(),
      row(h("span", { className: "grow" }, `On the floor: ${press.made.length} ${press.made.length === 1 ? "piece" : "pieces"}`),
        button("Collect", () => { press.made = []; update(); })),
      h("div", { className: "muted" }, `Last one: ${pillName(press.made.at(-1)!)}, ${press.made.at(-1)!.contents.contents.map((q) => `${reagents[q.id].name} ${units(q.amount)}u`).join(", ")}`),
    ] : []);
  };
  return {
    update,
    body: h("div", { className: "stack" }, status.row, divider(),
      row(loc("plumbing-pill-press-output-mode"), mode),
      row(loc("plumbing-pill-press-dosage"), dosage, setButton(setDosage)),
      row(loc("plumbing-pill-press-label"), label, setButton(setLabel)),
      divider(), pillBox, divider(),
      h("label", { className: "row" }, mixing, loc("plumbing-pill-press-mixing-mode")), mixBox, tray),
  };
}

function dispenserWindow(game: Game, entity: Entity): Content {
  const stock = entity.solution("fridge");
  const amounts = h("div", { className: "amounts" });
  const heldBox = h("div", { className: "held" });
  const list = h("div", { className: "stack tight" });
  const footer = h("div", { className: "footer" });
  const setAmount = () => amounts.replaceChildren(...DISPENSE_AMOUNTS.map((n) =>
    button(String(n), () => { game.dispenseAmount = n; setAmount(); }, n === game.dispenseAmount ? "pressed" : "")));
  setAmount();
  const update = () => {
    const { container, held } = game;
    refresh(heldBox, `${container.id} ${JSON.stringify(held.solution.contents)}`, () => [
      h("b", {}, held.name), h("div", { className: "muted" }, `${units(held.solution.volume)}/${units(held.solution.maxVolume)}u`),
      containerPicture(game, 112),
      h("div", { className: "list tall" }, ...held.solution.contents.map((q) =>
        h("div", { className: "line" }, `${reagents[q.id].name}: `, h("span", { className: "muted" }, `${units(q.amount)}u`)))),
      button("Clear", () => { held.solution.clear(); game.edits++; update(); }),
    ]);
    const sorted = [...stock.contents].sort((a, b) => reagents[a.id].name.localeCompare(reagents[b.id].name));
    const most = toFloat(entity.maxPerReagent!);
    refresh(list, JSON.stringify(sorted), () => sorted.map(({ id, amount }) => h("button", {
      type: "button", className: "stock", title: loc("plumbing-smart-dispenser-row-tooltip", { reagent: reagents[id].name, stored: units(amount), max: most }),
      onclick: () => {
        const taken = game.world.dispense(entity, id, game.held, fromInt(game.dispenseAmount));
        if (!taken) game.say(entity.x, entity.y, loc("plumbing-smart-dispenser-jug-full"));
        game.edits++;
        update();
      },
    }, loc("plumbing-smart-dispenser-reagent-entry", { reagent: reagents[id].name, amount: units(amount) }),
      h("i", {}, h("i", { style: `width:${(toFloat(amount) / most) * 100}%;background:${reagents[id].color}` })))));
    footer.textContent = sorted.length
      ? loc("plumbing-smart-dispenser-total", { count: sorted.length, total: units(stock.volume) }) : loc("plumbing-smart-dispenser-empty");
  };
  return {
    update,
    body: h("div", { className: "stack" },
      h("div", { className: "dispenser" }, h("div", { className: "stack tight" }, "Amount", amounts, heldBox), h("div", { className: "scroll" }, list)),
      divider(), footer, h("div", { className: "footer muted" }, loc("plumbing-smart-dispenser-hint"))),
  };
}

/** The container in hand, filled up to its level like the game draws it. */
export function containerPicture(game: Game, size: number): HTMLCanvasElement {
  return vesselPicture(game.container, game.held.solution, size);
}

/** With no title of its own, a window is called like its machine. */
const WINDOWS: { has: (e: Entity) => unknown; title: string; size: [number, number]; build: (game: Game, e: Entity) => Content }[] = [
  { has: (e) => e.filter ?? e.inline, title: "plumbing-filter-window-title", size: [350, 300], build: filterWindow },
  { has: (e) => e.reactor, title: "plumbing-reactor-window-title", size: [400, 450], build: reactorWindow },
  { has: (e) => e.synth, title: "plumbing-synthesizer-window-title", size: [300, 200], build: synthesizerWindow },
  { has: (e) => e.condenser, title: "Condenser", size: [320, 260], build: condenserWindow },
  { has: (e) => e.press, title: "plumbing-pill-press-window-title", size: [430, 420], build: pressWindow },
  { has: (e) => e.maxPerReagent !== undefined, title: "plumbing-smart-dispenser-window-title", size: [640, 460], build: dispenserWindow },
  { has: (e) => e.dispenser, title: "reagent-dispenser-bound-user-interface-title", size: [640, 460], build: reagentDispenserWindow },
  { has: (e) => e.master, title: "", size: [600, 520], build: masterWindow },
  { has: (e) => e.grinder, title: "grinder-menu-title", size: [480, 460], build: grinderWindow },
  { has: (e) => e.reclaimer, title: "", size: [420, 440], build: reclaimerWindow },
  { has: (e) => e.mixer, title: "", size: [320, 280], build: mixerWindow },
  { has: (e) => e.heater !== undefined, title: "", size: [320, 260], build: hotplateWindow },
  { has: (e) => e.isVessel, title: "", size: [300, 220], build: vesselWindow },
];

export const hasWindow = (entity: Entity): boolean => WINDOWS.some((w) => w.has(entity));

/** Not in the game: says on top of the window that old chemicals block the machine, which is easy to miss. */
function withBlockage(game: Game, entity: Entity, content: Content): Content {
  const notice = h("div", { className: "stack tight" });
  const update = () => {
    const old = [...new Set(leftovers(entity))].map((id) => reagents[id].name).join(", ");
    refresh(notice, old, () => [old && h("p", { className: "note bad" }, `Blocked: it still holds ${old} from before you changed it, and won't let it out.`),
      old && button("Empty it with the plunger", () => { game.usePlunger(entity); update(); }, "danger")]);
    content.update?.();
  };
  return { body: h("div", { className: "stack" }, notice, content.body), update };
}

export function openMachine(windows: Windows, game: Game, entity: Entity): void {
  const found = WINDOWS.find((w) => w.has(entity));
  if (!found) return;
  windows.show(`machine ${entity.id}`, found.title ? loc(found.title) : entity.def.name, found.size, () => withBlockage(game, entity, found.build(game, entity)),
    () => game.world.entities.get(entity.id) === entity);
}

export const describe = (entity: Entity): string => entities[entity.proto].desc;
