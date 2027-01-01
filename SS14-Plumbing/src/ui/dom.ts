type Child = Node | string | null | undefined | false;
type Props<K extends keyof HTMLElementTagNameMap> =
  Omit<Partial<HTMLElementTagNameMap[K]>, "style" | "dataset"> & { style?: string; data?: Record<string, string> };

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props<K> = {} as Props<K>, ...children: Child[]): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  const { style, data, ...rest } = props as Props<K> & { style?: string; data?: Record<string, string> };
  Object.assign(element, rest);
  if (style) element.style.cssText = style;
  if (data) Object.assign(element.dataset, data);
  element.append(...children.filter((c): c is Node | string => c !== null && c !== undefined && c !== false));
  return element;
}

export const button = (label: string, onclick: () => void, className = ""): HTMLButtonElement =>
  h("button", { type: "button", textContent: label, onclick, className });

/** Rewrites an element only when what it shows changed, so lists keep their scroll and selection. */
export function refresh(element: HTMLElement, key: string, build: () => Child[]): void {
  if (element.dataset.key === key) return;
  element.dataset.key = key;
  element.replaceChildren(...build().filter((c): c is Node | string => !!c));
}

/** Units the way the game writes them: no needless decimals. */
export const units = (cents: number): string => String(cents / 100);
