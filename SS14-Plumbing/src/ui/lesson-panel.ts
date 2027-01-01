/** The campaign on screen: the list of lessons and the panel of the one being played. */
import { button, h, refresh } from "./dom.ts";
import type { Game } from "./game.ts";
import { LESSONS, nextHint, type Hint, type Lesson } from "./lessons.ts";

export class LessonPanel {
  readonly root = h("aside", { className: "panel lesson", hidden: true });
  lesson: Lesson | null = null;
  hint: Hint | null = null;
  /** Hints stay on, one after the other, until they are turned off. */
  private hinting = false;
  /** Lessons finished so far */
  readonly done: Set<string>;
  /** Steps stay ticked, even if the chemicals move on */
  private ticked = new Set<number>();
  private readonly game: Game;
  private readonly open: (lesson: Lesson | null) => void;
  private readonly unfolded: () => void;

  /** `open` puts a lesson on the floor, or the sandbox when there is none. */
  constructor(game: Game, done: string[], open: (lesson: Lesson | null) => void, unfolded: () => void) {
    this.unfolded = unfolded;
    this.game = game;
    this.done = new Set(done.filter((id) => LESSONS.some((l) => l.id === id)));
    this.open = open;
  }

  get finished(): boolean {
    return this.lesson !== null && this.ticked.size === this.lesson.steps.length;
  }

  show(lesson: Lesson | null): void {
    this.lesson = lesson;
    this.hint = null;
    this.hinting = false;
    this.ticked.clear();
    this.root.hidden = !lesson;
    this.fold(false);
    this.update();
  }

  /** On a phone the panel shrinks to the step at hand. */
  fold(folded: boolean): boolean {
    return this.root.classList.toggle("folded", folded);
  }

  update(): void {
    const { lesson, game } = this;
    if (!lesson) return;
    lesson.steps.forEach((step, i) => { if (step.done(game.world)) this.ticked.add(i); });
    if (this.finished) this.done.add(lesson.id);
    const before = this.hint?.text;
    this.hint = this.hinting && !this.finished ? nextHint(lesson, game.world) : null;
    if (this.hint?.text !== before) game.edits++;
    this.draw(lesson);
  }

  private draw(lesson: Lesson): void {
    const message = this.hinting && !this.finished
      ? this.hint?.text ?? "Everything is in its place, so give it a moment. If the wrong chemical got in on the way, press Run again." : null;
    const number = LESSONS.indexOf(lesson);
    const next = LESSONS[number + 1];
    const current = lesson.steps.findIndex((_, i) => !this.ticked.has(i));
    refresh(this.root, JSON.stringify([lesson.id, [...this.ticked], message]), () => [
      h("header", { onclick: () => { if (!this.fold(!this.root.classList.contains("folded"))) this.unfolded(); } },
        h("b", {}, `${number + 1}/${LESSONS.length} ${lesson.title}`),
        h("button", { type: "button", className: "close", title: "Back to the sandbox", ariaLabel: "Back to the sandbox", onclick: (e) => { e.stopPropagation(); this.open(null); } })),
      h("p", { className: "brief" }, lesson.brief),
      h("ol", { className: "steps" }, ...lesson.steps.map((step, i) =>
        h("li", { className: this.ticked.has(i) ? "ticked" : i === current ? "current" : "" }, step.text))),
      message && h("p", { className: "note wait" }, message),
      this.finished && h("p", { className: "note good" }, lesson.learned),
      lesson.credit && h("p", { className: "muted" }, `${lesson.credit}.`),
      h("div", { className: "row" }, ...(this.finished
        ? [next ? button("Next lesson", () => this.open(next), "pressed") : button("Open the sandbox", () => this.open(null), "pressed")]
        : [button("Hint", () => { this.hinting = !this.hinting; this.update(); }, this.hinting ? "pressed" : ""), button("Run again", () => { this.game.restart(); this.game.setSpeed(1); }), button("Start over", () => this.open(lesson))])),
    ]);
  }

  /** The list of lessons, for a window. */
  list(): HTMLElement {
    const next = LESSONS.find((l) => !this.done.has(l.id));
    return h("div", { className: "stack" },
      h("p", {}, "Learn plumbing one step at a time, from the first duct to the medicine sets people build in a round. Or go straight to the sandbox and build what you want."),
      h("div", { className: "row" }, next && button(this.done.size ? "Continue" : "Start the first lesson", () => this.open(next), "pressed"), button("Sandbox", () => this.open(null))),
      h("div", { className: "list" }, ...LESSONS.flatMap((lesson, i) => [lesson.part && h("h3", {}, lesson.part), h("button", { type: "button", className: `item lesson-item${this.done.has(lesson.id) ? " ticked" : ""}`, onclick: () => this.open(lesson) },
        `${i + 1}. ${lesson.title}`)])));
  }
}
