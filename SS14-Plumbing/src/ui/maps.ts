/** The station maps: Medical and the corridors around it, cut out of the game's own maps by SS14-Atmos/gen/maps.py. */
import { Site, type StationMap, type TileKind } from "../engine/site.ts";
import index from "../maps/index.json" with { type: "json" };
import { button, h } from "./dom.ts";
import type { Build } from "./share.ts";
import { loadPictures } from "./sheet.ts";
import type { Content } from "./windows.ts";

/** What gen/maps.py writes. Every tile is a letter in `kinds`, and every prop is [picture, x, y, depth, solid]. */
interface MapFile {
  name: string; w: number; h: number;
  names: TileKind[]; kinds: string;
  skins: number[];
  props: [number, number, number, number, number?][];
  places: [number, number, number, number][];
  lab: [number, number];
}

const files = import.meta.glob<string>("../maps/*.{json,webp}", { query: "?url", import: "default", eager: true });
const urlOf = (file: string): string => files[`../maps/${file}`];
const maps = new Map<string, StationMap>();

/** The place a build stands on, fetched the first time. Null is the empty floor. */
export async function siteOf({ map: id, cleared }: Build): Promise<Site | null> {
  if (id === undefined || !index.some((m) => m.id === id)) return null;
  if (!maps.has(id)) {
    const reply = await fetch(urlOf(`${id}.json`));
    if (!reply.ok) throw new Error(`The map didn't arrive (${reply.status})`);
    const { name, w, h, names, kinds, skins, props, places, lab }: MapFile = await reply.json();
    await loadPictures(id, urlOf(`${id}.webp`), places);
    maps.set(id, {
      id, name, w, h, lab,
      kinds: [...kinds].map((letter) => names[letter.charCodeAt(0) - 97]),
      skins: skins.map((s) => (s < 0 ? null : s)),
      props: props.map(([art, x, y, depth, solid]) => ({ art, x, y, depth, ...(solid !== undefined && { solid: solid === 1 }) })),
    });
  }
  return new Site(maps.get(id)!, cleared);
}

/** The window to choose a station from. */
export function mapsWindow(open: (build: Build, name: string) => void): Content {
  return {
    body: h("div", { className: "stack" },
      h("p", { className: "muted" }, "Medical of every station in the rotation and the corridors around it, straight from the game's maps. Machines need a free tile: take furniture away with Deconstruct."),
      h("div", { className: "maps" }, ...index.map(({ id, name, w, h: height }) => h("div", { className: "map-card" },
        h("img", { src: urlOf(`${id}-preview.webp`), alt: "", loading: "lazy" }),
        h("div", { className: "row" }, h("b", { className: "grow" }, name), h("span", { className: "muted" }, `${w}×${height}`)),
        button("Build here", () => open({ pieces: [], map: id }, name)),
      ))),
      button("Back to an empty floor", () => open({ pieces: [] }, "Empty floor"))),
  };
}
