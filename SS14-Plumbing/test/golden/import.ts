/** Turns what the real server recorded into golden.json.gz. `node test/golden/import.ts scenarios.json recorded.json` */
import { readFileSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import type { Recorded } from "./compare.ts";
import type { Scenario } from "./scenarios.ts";

const [scenarios, recorded] = process.argv.slice(2, 4).map((path) => JSON.parse(readFileSync(path, "utf8")));

function state(piece: any): string {
  const held = Object.entries<any>(piece.held ?? {}).map(([name, { temperature, contents }]) =>
    `${name} ${contents.length ? Math.fround(temperature) : 0} ${contents.map(([id, cents]: [string, number]) => `${id}=${cents}`).join(",")}`);
  return [piece.running ? "running" : "idle", ...held].join("; ");
}

const puddle = ({ x, y, temperature, contents }: any): string =>
  `${x},${y} ${Math.fround(temperature)} ${contents.map(([id, cents]: [string, number]) => `${id}=${cents}`).join(",")}`;

/** Directions are packed four bits each: north, south, east, west for machines. */
function links({ layers, slots, pipe }: any): string {
  const found: string[] = [];
  for (const [i, side] of ["N", "S", "E", "W"].entries()) {
    if (slots !== undefined) {
      for (const [slot, layer] of [2, 0, 1].entries()) if ((slots >> (i * 4 + slot)) & 1) found.push(side + layer);
    } else if (layers !== undefined) {
      const layer = (layers >> (i * 4)) & 15;
      if (layer) found.push(`${side}${layer - 1}`);
    }
  }
  if (pipe !== undefined && slots === undefined) {
    for (let layer = 0; layer < 3; layer++) {
      for (const [bit, side] of ["N", "S", "W", "E"].entries()) if ((pipe >> (layer * 4 + bit)) & 1) found.push(side + layer);
    }
  }
  return found.sort().join(" ");
}

const golden = scenarios.map((scenario: Scenario, i: number) => {
  const { drains, untilPulse, steps, links: joined } = recorded[i];
  const result: Recorded = {
    drains,
    untilPulse,
    steps: steps.map((s: any) => ({
      tick: s.tick,
      order: s.order,
      state: s.state.map(state),
      ...(scenario.spills && { puddles: s.puddles.map(puddle).sort(), draws: s.draws }),
    })),
    links: joined.map(links),
  };
  return { scenario, recorded: result };
});
writeFileSync(new URL("golden.json.gz", import.meta.url), gzipSync(JSON.stringify(golden), { level: 9 }));
