/** The panel that plays a build and tells where every chemical went. */
import { reagents } from "../engine/data.ts";
import type { World } from "../engine/world.ts";
import { button, h, refresh, units } from "./dom.ts";
import { labelsOf } from "./explain.ts";
import type { Game } from "./game.ts";
import { findProblems, type Problem } from "./problems.ts";

const clockText = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
const chip = (id: string): HTMLElement => h("i", { className: "chip", style: `background:${reagents[id].color}` });

/** Every place that holds a chemical right now. */
function holders(world: World, id: string): { text: string; amount: number; x: number; y: number }[] {
  const found = [];
  for (const [entity, label] of labelsOf(world)) {
    const amount = [...entity.solutions.values()].reduce((sum, s) => sum + s.amountOf(id), 0);
    if (amount > 0) found.push({ text: `in the ${label}`, amount, x: entity.x, y: entity.y });
    const pressed = entity.press?.made.reduce((sum, pill) => sum + pill.contents.amountOf(id), 0) ?? 0;
    if (pressed > 0) found.push({ text: "in pills on the floor", amount: pressed, x: entity.x, y: entity.y });
  }
  for (const { solution, x, y } of world.puddles.list) {
    const amount = solution.amountOf(id);
    if (amount > 0) found.push({ text: "in a puddle", amount, x, y });
  }
  return found.sort((a, b) => b.amount - a.amount);
}

export class FlowPanel {
  readonly root = h("aside", { className: "panel flow", hidden: true });
  problems: Problem[] = [];
  private readonly game: Game;
  private readonly play = button("Play", () => this.game.setSpeed(this.game.speed ? 0 : 1));
  private readonly chips = h("div", { className: "chips" });
  private readonly body = h("div", { className: "stack tight scroll" });

  /** `look` moves the camera to a tile. `unfolded` hears when the panel grows back. */
  constructor(game: Game, look: (x: number, y: number) => void, unfolded: () => void) {
    this.game = game;
    this.look = look;
    const again = button("From the start", () => { game.restart(); game.setSpeed(1); });
    again.title = "Empty the machines, put back what you poured in, and run it again";
    const step = button("One round", () => game.step());
    step.title = "Let every machine take one turn, then pause";
    this.root.append(
      h("header", { onclick: () => { if (!this.fold(!this.root.classList.contains("folded"))) unfolded(); } }, h("b", {}, "Follow the flow"),
        h("button", { type: "button", className: "close", title: "Close", ariaLabel: "Close the flow", onclick: (e) => { e.stopPropagation(); this.show(false); } })),
      h("div", { className: "row" }, this.play, step, again), this.chips, this.body);
  }

  private readonly look: (x: number, y: number) => void;

  /** On a phone the panel shrinks to its buttons. Returns whether it is small now. */
  fold(folded: boolean): boolean {
    return this.root.classList.toggle("folded", folded);
  }

  show(shown: boolean): void {
    this.game.flow.open = shown;
    if (!shown) this.game.flow.focus = null;
    this.root.hidden = !shown;
    this.game.edits++;
  }

  update(): void {
    const { game } = this;
    const { flow, world } = game;
    if (!flow.open) return;
    this.problems = findProblems(world, flow);
    this.play.textContent = game.speed ? "Pause" : "Play";
    this.play.classList.toggle("pressed", game.speed > 0);
    const present = new Set(flow.seen);
    for (const e of world.entities.values()) for (const s of e.solutions.values()) for (const q of s.contents) present.add(q.id);
    if (flow.focus && !present.has(flow.focus)) flow.focus = null;
    refresh(this.chips, JSON.stringify([[...present], flow.focus]), () => [
      button("All", () => this.follow(null), flow.focus ? "" : "pressed"),
      ...[...present].map((id) => h("button", { type: "button", className: flow.focus === id ? "pressed" : "", onclick: () => this.follow(id) }, chip(id), reagents[id].name)),
    ]);
    if (flow.focus) this.story(flow.focus);
    else this.overview();
  }

  private follow(id: string | null): void {
    this.game.flow.focus = id;
    this.update();
  }

  private line(text: string, x: number, y: number, amount?: number, className = ""): HTMLElement {
    return h("button", { type: "button", className: `item ${className}`, onclick: () => this.look(x, y) }, amount === undefined ? text : h("b", {}, `${units(amount)}u `), amount === undefined ? null : text);
  }

  private story(id: string): void {
    const legs = [...(this.game.flow.legs.get(id)?.values() ?? [])];
    const now = holders(this.game.world, id);
    refresh(this.body, JSON.stringify([id, legs, now]), () => [
      h("h3", {}, `Where the ${reagents[id].name} went`),
      ...(legs.length ? legs.map((l) => this.line(l.text, l.x, l.y, l.amount)) : [h("p", { className: "muted" }, "It hasn't moved yet.")]),
      h("h3", {}, "Where it is now"),
      ...(now.length ? now.map((n) => this.line(n.text, n.x, n.y, n.amount)) : [h("p", { className: "muted" }, "None left: it was used up, destroyed or taken out.")]),
    ]);
  }

  private overview(): void {
    const { problems, game: { flow } } = this;
    const steps = flow.steps.slice(-30).reverse();
    refresh(this.body, JSON.stringify([problems, steps]), () => [
      h("h3", {}, problems.length ? "What to look at" : "Nothing wrong so far"),
      ...problems.map((p) => h("button", { type: "button", className: `item problem ${p.kind}`, onclick: () => this.look(p.x, p.y) }, h("b", {}, p.title), h("span", {}, p.text))),
      h("h3", {}, "What happened"),
      ...(steps.length ? steps.map((s) => h("button", { type: "button", className: "item", onclick: () => this.look(s.x, s.y) },
        h("span", { className: "muted" }, `${clockText(s.time)} `), chip(s.id), ` ${s.text}`)) : [h("p", { className: "muted" }, "Nothing has moved yet. Press Play.")]),
    ]);
  }
}
