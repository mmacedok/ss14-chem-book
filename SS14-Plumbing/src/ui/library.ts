/** Client and shared UI helpers for published community plumbing builds. */
import { reagents } from "../engine/data.ts";
import type { BuildSummary } from "../engine/summary.ts";
import { h } from "./dom.ts";

export const BUILDS_API = "https://cheat-chem-feedback.pages.dev/builds";
const AUTHOR_KEY = "ss14-plumbing-author";

export interface PublishedBuild {
  id: string;
  at: number;
  title: string;
  author: string;
  note: string;
  parentId?: string | null;
  parentTitle?: string | null;
  encoded: string;
  summary: BuildSummary;
}

export interface PublishPayload {
  title: string;
  author: string;
  note: string;
  parentId: string | null;
  parentTitle: string | null;
  encoded: string;
  summary: BuildSummary;
}

async function readJsonOrError<T>(reply: Response): Promise<T> {
  const data = await reply.json().catch(() => null);
  if (!reply.ok) {
    throw new Error(typeof data === "string" && data ? data : `Request failed (${reply.status})`);
  }
  return data as T;
}

export async function listBuilds(): Promise<PublishedBuild[]> {
  const reply = await fetch(BUILDS_API, { cache: "no-store" });
  const data = await readJsonOrError<PublishedBuild[]>(reply);
  return Array.isArray(data) ? data : [];
}

export async function getBuild(id: string): Promise<PublishedBuild> {
  const reply = await fetch(`${BUILDS_API}?id=${encodeURIComponent(id)}`, { cache: "no-store" });
  return readJsonOrError<PublishedBuild>(reply);
}

export async function publishBuild(payload: PublishPayload): Promise<PublishedBuild> {
  const reply = await fetch(BUILDS_API, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return readJsonOrError<PublishedBuild>(reply);
}

export function savedAuthor(): string {
  try {
    return localStorage.getItem(AUTHOR_KEY) ?? "";
  } catch {
    return "";
  }
}

export function keepAuthor(name: string): void {
  try {
    localStorage.setItem(AUTHOR_KEY, name);
  } catch { /* storage blocked */ }
}

export function formatWhen(ms: number): string {
  const diff = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diff < 60) return "just now";
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  if (diff < 86400 * 14) return `${Math.floor(diff / 86400)}d ago`;
  return new Date(ms).toLocaleDateString();
}

export function reagentChip(id: string, suffix = ""): HTMLElement {
  const info = reagents[id];
  const label = (info?.name ?? id) + suffix;
  return h("span", { className: "tag" },
    h("i", { className: "chip", style: `background:${info?.color ?? "#888"}` }),
    label,
  );
}

export function renderSummaryChips(summary: BuildSummary): HTMLElement | null {
  if (!summary.makes.length) return null;
  return h("div", { className: "pills-row" }, ...summary.makes.map((id) => reagentChip(id)));
}

export function renderMetaRow(summary: BuildSummary): HTMLElement {
  const rpldWord = summary.rplds === 1 ? "RPLD" : "RPLDs";
  return h("div", { className: "meta-row" },
    h("span", { className: "badge rpld" }, `${summary.charges} charges · ${summary.rplds} ${rpldWord}`),
    h("span", { className: "badge" }, `${summary.width}×${summary.height}`),
    h("span", { className: "badge" }, `${summary.machines}m · ${summary.ducts}d`),
    summary.verified && h("span", { className: "badge ok" }, "Verified"),
  );
}

export function renderPartsBreakdown(summary: BuildSummary, open = false): HTMLElement {
  return h("details", { className: "parts", open },
    h("summary", {}, `Parts & inputs (${summary.pieces} pieces · ${summary.charges} RPLD charges)`),
    h("div", { className: "parts-body" },
      summary.parts.length
        ? h("div", { className: "parts-list" }, ...summary.parts.map(([name, count, cost]) =>
          h("div", { className: "line" },
            h("span", { className: "grow" }, `${count}× ${name}`),
            h("span", { className: "muted" }, `${count * cost} ch`),
          )))
        : h("div", { className: "muted" }, "No parts placed."),
      summary.synths.length > 0 && h("div", { className: "stack tight" },
        h("span", { className: "muted" }, "Synthesizers"),
        h("div", { className: "pills-row" }, ...summary.synths.map((id) => reagentChip(id))),
      ),
      summary.inputs.length > 0 && h("div", { className: "stack tight" },
        h("span", { className: "muted" }, "Bring by hand"),
        h("div", { className: "pills-row" }, ...summary.inputs.map(([id, units]) => reagentChip(id, ` ${units}u`))),
      ),
    ),
  );
}
