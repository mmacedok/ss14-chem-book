/** Writes the list of lessons for the recipe book's Build & Learn tab. Usage: node gen/lessons.ts lessons.json */
import { writeFileSync } from "node:fs";
import { LESSONS } from "../src/ui/lessons.ts";

writeFileSync(process.argv[2], `${JSON.stringify(LESSONS.map(({ id, title, brief }) => ({ id, title, brief })))}\n`);
