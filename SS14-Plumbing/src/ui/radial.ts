/** The RPLD's radial menu, laid out like SimpleRadialMenu: sectors go counterclockwise from the top. */
import { loc, recipes, type Recipe } from "../engine/data.ts";
import { h } from "./dom.ts";
import { labelOf } from "./game.ts";
import { icon, picture } from "./sheet.ts";

interface Option { label: string; icon: string; pick: () => void }

const CATEGORIES = [
  { id: "PlumbingDucts", label: loc("rpld-component-ducts"), icon: "category_ducts" },
  { id: "PlumbingSupply", label: loc("rpld-component-supply"), icon: "tank" },
  { id: "PlumbingProduction", label: loc("rpld-component-production"), icon: "reaction_chamber" },
];
const SVG = "http://www.w3.org/2000/svg";

export const iconOf = (recipe: Recipe): string => recipe.sprite.split("/").at(-1)!.replace(".png", "");
function sector(inner: number, outer: number, from: number, to: number): string {
  const point = (r: number, a: number) => `${r * Math.cos(a)} ${-r * Math.sin(a)}`;
  const large = to - from > Math.PI ? 1 : 0;
  return `M${point(outer, from)}A${outer} ${outer} 0 ${large} 0 ${point(outer, to)}L${point(inner, to)}A${inner} ${inner} 0 ${large} 1 ${point(inner, from)}Z`;
}

export class RadialMenu {
  private readonly root = h("div", { className: "radial" });
  private readonly choose: (recipe: Recipe) => void;
  private at: [number, number] = [0, 0];

  constructor(parent: HTMLElement, choose: (recipe: Recipe) => void) {
    this.choose = choose;
    this.root.hidden = true;
    // Clicking outside the ring closes it, like in the game.
    this.root.addEventListener("pointerdown", (e) => e.target === this.root && this.close());
    this.root.addEventListener("contextmenu", (e) => e.preventDefault());
    parent.append(this.root);
  }

  get isOpen(): boolean { return !this.root.hidden; }
  close(): void { this.root.hidden = true; }

  open(x: number, y: number): void {
    this.at = [x, y];
    this.root.hidden = false;
    const nested = CATEGORIES.map((c): Option => ({
      label: c.label, icon: c.icon, pick: () => this.show(recipes.filter((r) => r.category === c.id).map((r) => this.option(r)), true),
    }));
    this.show([...nested, ...recipes.filter((r) => r.category === "Main").map((r) => this.option(r))], false);
  }

  private option(recipe: Recipe): Option {
    return {
      label: labelOf(recipe),
      icon: iconOf(recipe),
      pick: () => {
        this.close();
        this.choose(recipe);
      },
    };
  }

  private show(options: Option[], canGoBack: boolean): void {
    const radius = 100 + options.length * 5;
    const [inner, outer] = [radius * 0.5, radius * 1.5];
    const [width, height] = [window.innerWidth, window.innerHeight];
    const scale = Math.min(1, (Math.min(width, height) - 16) / (outer * 2));
    const edge = outer * scale + 8;
    const [x, y] = [[this.at[0], width], [this.at[1], height]].map(([v, size]) => Math.min(Math.max(v, edge), size - edge));
    const svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("viewBox", `${-outer} ${-outer} ${outer * 2} ${outer * 2}`);
    const caption = h("div", { className: "radial-caption" });
    const ring = h("div", { className: "radial-ring", style: `left:${x}px;top:${y}px;--outer:${outer}px;transform:scale(${scale})` });
    const step = (Math.PI * 2) / options.length;
    ring.append(svg as unknown as Node, ...options.map((option, i) => {
      const path = document.createElementNS(SVG, "path");
      path.setAttribute("d", sector(inner, outer, Math.PI / 2 + step * i, Math.PI / 2 + step * (i + 1)));
      path.addEventListener("click", option.pick);
      path.addEventListener("pointerenter", () => (caption.textContent = option.label));
      path.addEventListener("pointerleave", () => (caption.textContent = ""));
      svg.append(path);
      const angle = Math.PI / 2 + step * (i + 0.5);
      return h("div", {
        className: "radial-item",
        style: `left:${outer + radius * Math.cos(angle)}px;top:${outer - radius * Math.sin(angle)}px`,
      }, icon(option.icon, 64), h("span", {}, option.label));
    }));
    const middle = h("button", {
      type: "button", className: "radial-middle", title: canGoBack ? "Back" : "Close",
      onclick: () => (canGoBack ? this.open(...this.at) : this.close()),
    }, picture(64, { name: canGoBack ? "menu/back_normal" : "menu/close_normal" }));
    ring.append(middle, caption);
    this.root.replaceChildren(ring);
  }
}
