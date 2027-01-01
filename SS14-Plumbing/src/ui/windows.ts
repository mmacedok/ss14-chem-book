/** Draggable windows in the game's style. On a phone they are sheets at the bottom, one at a time. */
import { h } from "./dom.ts";

export interface Content { body: HTMLElement; update?: () => void }
interface Open { root: HTMLElement; update?: () => void; alive: () => boolean }

export const isPhone = (): boolean => window.matchMedia("(max-width: 720px), (max-height: 480px)").matches;

export class Windows {
  private readonly open = new Map<string, Open>();
  private readonly parent: HTMLElement;
  private top = 1;

  constructor(parent: HTMLElement) {
    this.parent = parent;
  }

  get any(): boolean { return this.open.size > 0; }

  /** Opens a window, or brings it forward if it is already there. `alive` closes it when its machine is gone. */
  show(id: string, title: string, size: [number, number], build: () => Content, alive: () => boolean = () => true): void {
    const existing = this.open.get(id);
    if (existing) return this.raise(existing.root);
    if (isPhone()) this.closeAll();
    const { body, update } = build();
    const header = h("header", {}, h("span", {}, title), h("button", {
      type: "button", className: "close", title: "Close", ariaLabel: `Close ${title}`, onclick: () => this.close(id),
    }));
    const root = h("section", { className: "window", style: `width:${size[0]}px;min-height:${size[1]}px` }, header, h("div", { className: "content" }, body));
    root.addEventListener("pointerdown", () => this.raise(root));
    const shift = (this.open.size % 6) * 28;
    root.style.left = `${Math.max(document.querySelector(".panel:not([hidden])") ? 330 : 8, window.innerWidth / 2 - size[0] / 2 - 220 + shift)}px`;
    root.style.top = `${70 + shift}px`;
    drag(root, header);
    this.open.set(id, { root, update, alive });
    this.parent.append(root);
    this.raise(root);
    update?.();
  }

  private raise(root: HTMLElement): void {
    root.style.zIndex = String(++this.top);
  }

  close(id: string): void {
    this.open.get(id)?.root.remove();
    this.open.delete(id);
  }

  closeAll(): void {
    for (const id of [...this.open.keys()]) this.close(id);
  }

  /** Closes the window in front. */
  closeTop(): void {
    const [front] = [...this.open].sort((a, b) => Number(b[1].root.style.zIndex) - Number(a[1].root.style.zIndex));
    if (front) this.close(front[0]);
  }

  update(): void {
    for (const [id, { alive, update }] of [...this.open]) {
      if (alive()) update?.();
      else this.close(id);
    }
  }
}

function drag(root: HTMLElement, handle: HTMLElement): void {
  handle.addEventListener("pointerdown", (start) => {
    if (isPhone() || (start.target as HTMLElement).closest("button")) return;
    const box = root.getBoundingClientRect();
    handle.setPointerCapture(start.pointerId);
    const move = (e: PointerEvent) => {
      root.style.left = `${Math.min(Math.max(box.left + e.clientX - start.clientX, 60 - box.width), window.innerWidth - 60)}px`;
      root.style.top = `${Math.min(Math.max(box.top + e.clientY - start.clientY, 0), window.innerHeight - 30)}px`;
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("lostpointercapture", () => handle.removeEventListener("pointermove", move), { once: true });
  });
}
