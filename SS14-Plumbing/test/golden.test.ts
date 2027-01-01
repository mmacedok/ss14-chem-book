/** The same layouts, run once inside the real Starlight server and here again: every update has to match to the cent. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { gunzipSync } from "node:zlib";
import { compare } from "./golden/compare.ts";

const golden = JSON.parse(gunzipSync(readFileSync(new URL("golden/golden.json.gz", import.meta.url))).toString());

for (const { scenario, recorded } of golden) {
  test(`same as the game: ${scenario.name}`, () => assert.equal(compare(scenario, recorded), null));
}
