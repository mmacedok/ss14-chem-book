/** Windows of the machines you work with by hand: dispensers, ChemMasters, grinders, mixers, the hotplate and containers on the floor. */
import { dispense, DISPENSE_AMOUNTS, feed, MASTER_AMOUNTS, masterMove, pack, reclaim, startGrinding, startMixing } from "../engine/bench.ts";
import { grindables, loc, reagents, vessels, type VesselKind } from "../engine/data.ts";
import { GRINDER_ROOM, type Entity } from "../engine/entity.ts";
import { fromInt } from "../engine/fixed.ts";
import { Solution } from "../engine/solution.ts";
import { accepts } from "../engine/vessels.ts";
import { SECOND } from "../engine/world.ts";
import { chances } from "./chances.ts";
import { button, h, refresh, units } from "./dom.ts";
import { CONTAINERS, type Game } from "./game.ts";
import { vesselLayers } from "./looks.ts";
import { picture } from "./sheet.ts";
import type { Content } from "./windows.ts";

const row = (...children: (Node | string | false)[]) => h("div", { className: "row" }, ...children);
const divider = () => h("hr");
const heading = (text: string) => h("h3", {}, text);
const chip = (id: string) => h("i", { className: "chip", style: `background:${reagents[id].color}` });
const nameOf = (id: string) => reagents[id].name;
const byName = (a: string, b: string) => nameOf(a).localeCompare(nameOf(b));
const fill = (solution: Solution) => `${units(solution.volume)}/${units(solution.maxVolume)}u`;
const contentsOf = (solution: Solution): HTMLElement[] => solution.contents.map((q) =>
  h("div", { className: "line" }, chip(q.id), h("span", { className: "grow" }, nameOf(q.id)), `${units(q.amount)}u`));

const EMPTY = new Solution();

export const vesselPicture = (kind: VesselKind, solution: Solution, size: number): HTMLCanvasElement => picture(size, ...vesselLayers(kind, solution));

interface Part { root: HTMLElement; update: () => void }

/** The container in a machine: its picture, what is in it, and the buttons that move it. */
function slotBox(game: Game, entity: Entity, name: string, extra?: () => HTMLElement[]): Part {
  const root = h("div", { className: "slot-box" });
  const slot = entity.slots.get(name)!;
  const update = () => {
    const { vessel } = slot;
    const fits = accepts(slot, game.container);
    const key = JSON.stringify([vessel?.kind.id, vessel?.solution.contents, vessel?.solution.temperature.toFixed(1), game.container.id, game.held.solution.volume > 0, extra?.().length]);
    refresh(root, key, () => vessel ? [
      row(vesselPicture(vessel.kind, vessel.solution, 64), h("div", { className: "stack tight grow" }, h("b", {}, vessel.kind.name),
        h("span", { className: "muted" }, `${fill(vessel.solution)}${vessel.solution.volume ? ` at ${vessel.solution.temperature.toFixed(1)} K` : ""}`))),
      h("div", { className: "list" }, ...(vessel.solution.contents.length ? contentsOf(vessel.solution) : [h("div", { className: "muted" }, "Empty")])),
      row(button(loc("chem-master-window-eject-button"), () => { game.ejectHeld(entity, name); update(); }),
        button(loc("reagent-dispenser-window-clear-button"), () => { vessel.solution.clear(); game.worked(entity, null); update(); }), ...(extra?.() ?? [])),
    ] : [
      h("div", { className: "muted" }, loc("reagent-dispenser-window-no-container-loaded-text")),
      fits && button(`Put in the ${game.held.name} you hold`, () => { game.insertHeld(entity, name); update(); }),
      h("div", { className: "kinds" }, ...CONTAINERS.filter((c) => accepts(slot, c)).map((c) => h("button", {
        type: "button", title: `Put in an empty ${c.name}`, onclick: () => { game.insertNew(entity, name, c); update(); },
      }, vesselPicture(c, EMPTY, 32), h("span", {}, `${c.name} ${c.units}u`)))),
    ]);
  };
  return { root, update };
}

/** Lets the pipes draw from the container inside. */
function valveButton(game: Game, entity: Entity, key: string): Part {
  const root = button("", () => { entity.outlet!.enabled = !entity.outlet!.enabled; game.edits++; update(); });
  root.title = "Open it to let the pipes draw from the beaker inside";
  const update = () => {
    root.textContent = loc(`${key}-window-valve-${entity.outlet!.enabled ? "open" : "closed"}`);
    root.classList.toggle("pressed", entity.outlet!.enabled);
  };
  return { root, update };
}

function amountButtons(amounts: number[], current: () => number, set: (n: number) => void, all = false): Part {
  const root = h("div", { className: "amounts" });
  const update = () => refresh(root, String(current()), () => [
    ...amounts.map((n) => button(String(n), () => { set(n); update(); }, n === current() ? "pressed" : "")),
    all && button(loc("chem-master-window-buffer-all-amount"), () => { set(ALL); update(); }, current() === ALL ? "pressed" : ""),
  ]);
  return { root, update };
}
const ALL = 100000;

export function reagentDispenserWindow(game: Game, entity: Entity): Content {
  const dispenser = entity.dispenser!;
  const made = Object.keys(dispenser.costs);
  const amounts = amountButtons(DISPENSE_AMOUNTS, () => dispenser.amount, (n) => { dispenser.amount = n; });
  const beaker = slotBox(game, entity, "beakerSlot");
  const valve = valveButton(game, entity, "reagent-dispenser");
  const energy = h("div", { className: "progress" }, h("div"));
  const energyText = h("span", { className: "muted" });
  const stock = h("div", { className: "stock-grid" });
  const give = (id: string) => {
    const before = entity.beaker!.vessel ? entity.beaker!.vessel.solution.amountOf(id) : 0;
    const { refusal, amount } = dispense(entity, id, game.world);
    if (amount > 0) {
      game.flow.poured(entity, id, amount);
      if (entity.beaker!.vessel!.solution.amountOf(id) >= before) game.onSound("glug");
    }
    game.worked(entity, refusal);
    update();
  };
  const update = () => {
    amounts.update();
    beaker.update();
    valve.update();
    const charge = (game.world.batteryCharge(dispenser) / dispenser.battery.max) * 100;
    (energy.firstElementChild as HTMLElement).style.width = `${charge}%`;
    energyText.textContent = loc("reagent-dispenser-energy-display", { amount: charge.toFixed(0) });
    refresh(stock, JSON.stringify(dispenser.jugs), () => [
      ...made.map((id) => [id, null] as const), ...dispenser.jugs.map((j) => [j.id, j] as const),
    ].sort(([a], [b]) => byName(a, b)).map(([id, jug]) => h("button", {
      type: "button", className: "stock", onclick: () => give(id), disabled: jug?.left === 0,
      title: jug ? `From the bottle inside: ${units(jug.left)}u left` : `Made with energy from its power cell: ${dispenser.costs[id]} for each unit`,
    }, chip(id), ` ${nameOf(id)}`, h("span", { className: "muted" }, jug ? ` ${units(jug.left)}u` : ""))));
  };
  return {
    update,
    body: h("div", { className: "stack" },
      h("div", { className: "dispenser" },
        h("div", { className: "stack tight" }, loc("reagent-dispenser-window-amount-to-dispense-label"), amounts.root, beaker.root),
        h("div", { className: "stack" }, ...(made.length ? [row(energyText, energy)] : []), stock)),
      divider(), row(valve.root, button("Refill the bottles", () => { for (const jug of dispenser.jugs) jug.left = jug.full; game.worked(entity, null); update(); }))),
  };
}

const OUTPUTS = vessels.filter((v) => v.holds || v.tags.includes("Bottle"));

export function masterWindow(game: Game, entity: Entity): Content {
  const master = entity.master!;
  const buffer = entity.solution("buffer");
  const output = entity.slots.get("outputSlot")!;
  const amounts = amountButtons(MASTER_AMOUNTS, () => master.amount, (n) => { master.amount = n; }, true);
  const mode = h("div", { className: "group" });
  const source = h("div", { className: "group" });
  const beaker = slotBox(game, entity, "beakerSlot");
  const valve = valveButton(game, entity, "chem-master");
  const inBeaker = h("div", { className: "list" });
  const inBuffer = h("div", { className: "list tall" });
  const bufferTitle = h("h3");
  const pick = (root: HTMLElement, labels: [string, string], on: () => boolean, set: (on: boolean) => void) => refresh(root, String(on()), () =>
    labels.map((text, i) => button(text, () => { set(i === 1); update(); }, (i === 1) === on() ? "pressed" : "")));
  const lines = (root: HTMLElement, solution: Solution | undefined, fromBuffer: boolean, nothing: string) =>
    refresh(root, JSON.stringify([solution?.contents, master.amount, master.discard]), () => solution?.contents.length ? solution.contents.map((q) => h("button", {
      type: "button", className: "item line", title: master.discard ? "Throw this much of it away" : `Move this much of it to the ${fromBuffer ? "beaker" : "buffer"}`,
      onclick: () => { masterMove(entity, q.id, fromInt(master.amount), fromBuffer, game.world); game.worked(entity, null, true); update(); },
    }, chip(q.id), h("span", { className: "grow" }, nameOf(q.id)), `${units(q.amount)}u`)) : [h("div", { className: "muted" }, nothing)]);
  const number = (value: string, label: string) => h("input", { type: "text", className: "short", value, inputMode: "numeric", ariaLabel: label });
  const dose = number(String(master.dosage), loc("chem-master-window-dose-label"));
  const count = number("10", loc("chem-master-window-pills-number-label"));
  const label = h("input", { type: "text", className: "grow", value: master.label, maxLength: 50, ariaLabel: loc("chem-master-current-text-label"), oninput: () => { master.label = label.value; } });
  const pills = Array.from({ length: 20 }, (_, i) => h("button", {
    type: "button", className: "pill", title: `Pill ${i + 1}`, onclick: () => { master.pillType = i; update(); },
  }, picture(32, { name: `pills/pill${i + 1}` })));
  const pillBox = h("div", { className: "pills" }, ...pills);
  const countRow = row(loc("chem-master-window-pills-number-label"), count);
  const tray = h("div", { className: "stack tight" });
  const create = () => {
    master.dosage = Math.max(1, Math.trunc(Number(dose.value)) || 1);
    const refusal = pack(entity, master.dosage, Math.max(1, Math.trunc(Number(count.value)) || 1), game.world);
    if (!refusal) game.onSound("click");
    game.worked(entity, refusal, true);
    update();
  };
  const update = () => {
    amounts.update();
    beaker.update();
    valve.update();
    pick(mode, [loc("chem-master-window-transfer-button"), loc("chem-master-window-discard-button")], () => master.discard, (on) => { master.discard = on; });
    pick(source, [loc("chem-master-output-beaker-draw"), loc("chem-master-output-buffer-draw")], () => master.internal, (on) => { master.internal = on; });
    lines(inBeaker, entity.beaker!.vessel?.solution, false, loc("chem-master-window-no-container-loaded-text"));
    lines(inBuffer, buffer, true, loc("chem-master-window-buffer-empty-text"));
    inBeaker.hidden = !entity.beaker!.vessel?.solution.contents.length;
    bufferTitle.textContent = `${loc("chem-master-window-buffer-text")} ${fill(buffer)}`;
    const out = output.vessel;
    pillBox.hidden = !out?.kind.tags.includes("PillCanister");
    countRow.hidden = !out || out.kind.units > 0;
    const most = !out ? 0 : out.kind.units || (out.kind.tags.includes("PatchPack") ? master.limit.patch : master.limit.pill);
    pills.forEach((p, i) => p.classList.toggle("pressed", i === master.pillType));
    refresh(tray, JSON.stringify([out?.kind.id, out?.pills.length, out?.solution.contents, out?.label]), () => out ? [
      row(vesselPicture(out.kind, out.solution, 48), h("div", { className: "stack tight grow" }, h("b", {}, out.kind.name + (out.label && ` (${out.label})`)),
        h("span", { className: "muted" }, out.kind.units ? fill(out.solution) : `${out.pills.length}/${out.kind.holds}, up to ${most}u each`)),
      button(loc("chem-master-window-eject-button"), () => { output.vessel = null; game.worked(entity, null); update(); })),
      out.pills.length > 0 && h("div", { className: "muted" }, `Last one: ${out.pills.at(-1)!.contents.contents.map((q) => `${nameOf(q.id)} ${units(q.amount)}u`).join(", ")}`),
      out.kind.units > 0 && h("div", {}, ...contentsOf(out.solution)),
    ] : [
      h("div", { className: "muted" }, loc("chem-master-window-no-output-container-loaded-text")),
      h("div", { className: "kinds three" }, ...OUTPUTS.map((kind) => h("button", { type: "button", onclick: () => { game.insertNew(entity, "outputSlot", kind); update(); } },
        vesselPicture(kind, EMPTY, 32), h("span", {}, kind.name)))),
    ]);
  };
  return {
    update,
    body: h("div", { className: "stack" },
      h("div", { className: "dispenser" },
        h("div", { className: "stack tight" }, mode, amounts.root, beaker.root),
        h("div", { className: "stack tight" }, heading(loc("chem-master-window-container-label")), inBeaker, bufferTitle, inBuffer, valve.root)),
      divider(), row(heading(loc("chem-master-window-packaging-text")), loc("chem-master-output-source"), source), tray, pillBox,
      row(loc("chem-master-current-text-label"), label), row(loc("chem-master-window-dose-label"), dose, countRow, button(loc("chem-master-window-create-button"), create))),
  };
}

/** A box that finds things to grind by their name or by what they give. */
function itemPicker(take: (id: string, count: number) => void, label: string, useful: (id: string) => boolean): HTMLElement {
  const list = h("div", { className: "list tall" });
  const search = h("input", { type: "text", className: "grow", placeholder: "Banana, steel, welding fuel…", ariaLabel: "Find something to grind", oninput: () => draw() });
  const count = h("input", { type: "text", className: "short", value: "1", inputMode: "numeric", ariaLabel: "How many" });
  const gives = (reagent: [string, number][]) => reagent.map(([id, n]) => `${nameOf(id)} ${n}u`).join(", ");
  const draw = () => {
    const text = search.value.trim().toLowerCase();
    const found = [...grindables.values()].filter((g) => useful(g.id) && (!text || g.name.toLowerCase().includes(text) || [...g.grind, ...g.juice].some(([id]) => nameOf(id).toLowerCase().includes(text))));
    list.replaceChildren(...found.slice(0, 80).map((g) => h("button", {
      type: "button", className: "item", onclick: () => take(g.id, Math.min(Math.max(1, Math.trunc(Number(count.value)) || 1), 30)),
    }, h("b", {}, g.name), h("span", { className: "muted" }, ` ${[g.grind.length && `grind: ${gives(g.grind)}`, g.juice.length && `juice: ${gives(g.juice)}`].filter(Boolean).join("; ")}`))),
      ...(found.length ? [] : [h("div", { className: "muted" }, "Nothing found.")]));
  };
  draw();
  return h("div", { className: "stack tight" }, row(heading(label), count, "at a time"), search, list);
}

export function grinderWindow(game: Game, entity: Entity): Content {
  const grinder = entity.grinder!;
  const beaker = slotBox(game, entity, "beakerSlot");
  const chamber = h("div", { className: "list" });
  const bar = h("div", { className: "progress" }, h("div"));
  const run = (program: "grind" | "juice") => { game.worked(entity, startGrinding(entity, program, game.world)); update(); };
  const grind = button(loc("grinder-menu-grind-button"), () => run("grind"));
  const juice = button(loc("grinder-menu-juice-button"), () => run("juice"));
  const title = h("h3");
  const update = () => {
    beaker.update();
    title.textContent = `${loc("grinder-menu-chamber-content-box-label")} ${grinder.items.length}/${GRINDER_ROOM}`;
    refresh(chamber, JSON.stringify(grinder.items), () => grinder.items.length ? grinder.items.map(({ id, count }, i) => h("button", {
      type: "button", className: "item", title: "Take it out", onclick: () => { if (!grinder.program) grinder.items.splice(i, 1); game.worked(entity, null); update(); },
    }, `${grindables.get(id)!.name}${count > 1 ? ` ×${count}` : ""}`)) : [h("div", { className: "muted" }, loc("grinder-menu-beaker-content-box-is-empty"))]);
    grind.disabled = juice.disabled = grinder.program !== null;
    (bar.firstElementChild as HTMLElement).style.width = grinder.program ? `${100 - ((grinder.end - game.world.time) / SECOND / 3.5) * 100}%` : "0";
  };
  return {
    update,
    body: h("div", { className: "stack" },
      h("div", { className: "dispenser" }, beaker.root, h("div", { className: "stack tight" }, title, chamber, row(grind, juice), bar)),
      divider(), itemPicker((id, count) => {
        if (!feed(entity, id, count)) game.say(entity.x, entity.y, grinder.program ? "Not while it is running." : `It takes ${GRINDER_ROOM} things at a time.`);
        game.worked(entity, null);
        update();
      }, "Put in", () => true)),
  };
}

export function reclaimerWindow(game: Game, entity: Entity): Content {
  const tank = entity.solution("solution");
  const toggle = button("", () => { entity.reclaimer!.enabled = !entity.reclaimer!.enabled; game.edits++; update(); }, "toggle");
  const held = h("div", { className: "stack tight" });
  const update = () => {
    toggle.textContent = `Belt: ${entity.reclaimer!.enabled ? "on" : "off"}`;
    toggle.classList.toggle("pressed", entity.reclaimer!.enabled);
    refresh(held, JSON.stringify(tank.contents), () => [heading(`Inside ${fill(tank)}`), ...contentsOf(tank)]);
  };
  return {
    update,
    body: h("div", { className: "stack" }, row(toggle, h("span", { className: "muted grow" }, "In a round it stands on a conveyor belt and its switch starts both.")), held, divider(),
      itemPicker((id, count) => {
        let refusal = null;
        for (let i = 0; i < count && !refusal; i++) refusal = reclaim(entity, id, game.world);
        if (!refusal) for (const [reagent, n] of grindables.get(id)!.grind) game.flow.poured(entity, reagent, fromInt(n * count));
        game.worked(entity, refusal, true);
        update();
      }, "Send in", (id) => grindables.get(id)!.grind.length > 0),
      h("div", { className: "muted" }, "A stack counts as one piece here: send sheets in one by one or the rest is lost.")),
  };
}

export function mixerWindow(game: Game, entity: Entity): Content {
  const mixer = entity.mixer!;
  const beaker = slotBox(game, entity, "mixer");
  const start = button(loc("solution-container-mixer-activate"), () => { game.worked(entity, startMixing(entity, game.world)); update(); });
  const bar = h("div", { className: "progress" }, h("div"));
  const update = () => {
    beaker.update();
    start.disabled = mixer.end !== null;
    (bar.firstElementChild as HTMLElement).style.width = mixer.end === null ? "0" : `${100 - ((mixer.end - game.world.time) / SECOND / mixer.seconds) * 100}%`;
  };
  return { update, body: h("div", { className: "stack" }, beaker.root, divider(), row(start, `Takes ${mixer.seconds} seconds`), bar) };
}

export function hotplateWindow(game: Game, entity: Entity): Content {
  const plate = slotBox(game, entity, "placed");
  return { update: plate.update, body: h("div", { className: "stack" }, plate.root, h("div", { className: "muted" }, `Heats with ${entity.heater} W while something stands on it. There is no switch: take it off when it is hot enough.`)) };
}

/** A beaker or jug on the floor. */
export function vesselWindow(game: Game, entity: Entity): Content {
  const solution = entity.solutions.values().next().value!;
  const kind = vessels.find((v) => v.id === entity.proto)!;
  const inside = h("div", { className: "stack tight" });
  return {
    update: () => refresh(inside, JSON.stringify([solution.contents, solution.temperature.toFixed(1)]), () => [
      row(vesselPicture(kind, solution, 64), h("span", { className: "muted" }, `${fill(solution)}${solution.volume ? ` at ${solution.temperature.toFixed(1)} K` : ""}`)),
      ...contentsOf(solution), ...chances(solution).map((text) => h("p", { className: "note wait" }, text)),
    ]),
    body: h("div", { className: "stack" }, inside, divider(), row(button("Pick up", () => game.pickUp(entity)), button("Stir", () => game.mix("Stir", entity)),
      kind.shakes && button(loc("shakeable-verb"), () => game.mix("Shake", entity)), button("Empty it", () => { solution.clear(); game.worked(entity, null, true); }))),
  };
}
