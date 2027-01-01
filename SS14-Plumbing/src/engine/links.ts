import type { Entity } from "./entity.ts";
import { E, N, offset, S, W } from "./nodes.ts";

export interface Link { dir: number; layer: number }

/**
 * The sides of a duct or machine that are joined to a neighbour, as its sprite shows them. A machine or manifold
 * shows its own layer, and only for neighbours on it. A plain duct shows the neighbour's layer, even if it differs.
 */
export function linksOf(entity: Entity): Link[] {
  const links: Link[] = [];
  const plain = entity.isDuct && !entity.manifold;
  for (const node of entity.nodes) {
    for (const dir of [N, S, W, E]) {
      if (!(node.dir & dir)) continue;
      const [dx, dy] = offset(dir);
      const near = [...node.reachable].filter(({ owner }) => owner !== entity && owner.x === entity.x + dx && owner.y === entity.y + dy);
      const layers = plain ? new Set(near.map((n) => n.layer)) : near.some((n) => n.layer === node.layer) ? [node.layer] : [];
      for (const layer of layers) links.push({ dir, layer });
    }
  }
  return links;
}
