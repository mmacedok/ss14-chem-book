/** Builds as text: deflated JSON in the address, so a link carries the whole thing. */
const KEY = "ss14-plumbing";

async function through(bytes: Uint8Array<ArrayBuffer>, stream: CompressionStream | DecompressionStream): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
}

/** The pieces, and the station map they stand on if it isn't the empty floor, with the furniture taken out of it. */
export interface Build { pieces: object[]; map?: string; cleared?: number[] }

/** Builds without a map are only their pieces, like the ones from before there were maps. */
function read(data: unknown): Build {
  const { pieces, map, cleared } = (Array.isArray(data) ? { pieces: data } : data ?? {}) as Partial<Build>;
  if (!Array.isArray(pieces)) throw new Error("Not a build");
  return typeof map === "string" ? { pieces, map, cleared: Array.isArray(cleared) ? cleared.filter(Number.isInteger) : [] } : { pieces };
}

export async function encode(build: Build): Promise<string> {
  const packed = await through(new TextEncoder().encode(JSON.stringify(build.map ? build : build.pieces)), new CompressionStream("deflate-raw"));
  let text = "";
  for (const byte of packed) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function decode(text: string): Promise<Build> {
  const packed = Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  return read(JSON.parse(new TextDecoder().decode(await through(packed, new DecompressionStream("deflate-raw")))));
}

/** `build` is the sandbox and `before` what was in it when a link took its place. A lesson in progress keeps its own. */
export interface Kept { build: Build; before?: Build; slots: string[]; machines?: string[]; unlimited: boolean; muted: boolean; done: string[]; lesson?: { id: string; build: object[] } }

/** Storage can be blocked or full. The sandbox works without it. */
export function keep(state: Kept): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch { /* nothing to do about it */ }
}

export function kept(): Partial<Kept> | null {
  try {
    const state = JSON.parse(localStorage.getItem(KEY) ?? "null");
    return state && { ...state, build: state.build && read(state.build), before: state.before && read(state.before) };
  } catch {
    return null;
  }
}
