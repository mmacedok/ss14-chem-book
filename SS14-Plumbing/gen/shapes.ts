/** The smallest build of each shape, kept in shapes.json: working one out takes a while and the answer never changes. */
import { once } from "node:events";
import { readFileSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { isMainThread, parentPort, Worker } from "node:worker_threads";
import { compact, type Piece, type Shape } from "./compact.ts";

export type { Shape } from "./compact.ts";
const FILE = new URL("shapes.json", import.meta.url);
const keyOf = (shape: Shape): string => shape.map(Number).join("-");

if (!isMainThread) parentPort!.on("message", (shape: Shape) => parentPort!.postMessage(compact(shape)));

class Shapes {
  private readonly known: Record<string, [string, number, number, number][]> = JSON.parse(readFileSync(FILE, "utf8"));

  /** Works out the shapes that aren't known yet, on half of the cores. */
  async prepare(shapes: Shape[]): Promise<void> {
    const left = [...new Map(shapes.map((shape) => [keyOf(shape), shape])).values()].filter((shape) => !this.known[keyOf(shape)]);
    const work = async (): Promise<void> => {
      const worker = new Worker(new URL(import.meta.url));
      for (let shape = left.pop(); shape; shape = left.pop()) {
        worker.postMessage(shape);
        const [pieces] = (await once(worker, "message")) as [Piece[]]; // Rejects if the worker fails.
        this.keep(shape, pieces);
      }
      await worker.terminate();
    };
    await Promise.all(Array.from({ length: Math.min(left.length, Math.max(1, availableParallelism() >> 1)) }, work));
  }

  get(shape: Shape): Piece[] {
    if (!this.known[keyOf(shape)]) this.keep(shape, compact(shape));
    return this.known[keyOf(shape)].map(([p, x, y, r]) => ({ p, x, y, r }));
  }

  private keep(shape: Shape, pieces: Piece[]): void {
    this.known[keyOf(shape)] = pieces.map(({ p, x, y, r }) => [p, x, y, r]);
    writeFileSync(FILE, `${JSON.stringify(this.known)}\n`);
  }
}

export const shapes = new Shapes();
