# SS14 Plumbing

A browser sandbox for the chemistry plumbing of Space Station 14's Starlight fork. Build with the game's own pieces, rules and sprites, on a PC or a phone, without opening the game.

- **Learn:** 19 lessons, from the first duct to the medicine sets people build in a round.
- **Flow:** plays a build and shows where every chemical goes, what became of it and what is wrong.
- **Sandbox:** everything that the RPLD makes in its radial menu, every other chemistry machine in a menu of its own, containers, plunger, screwdriver, undo and links that carry a whole build. The Builds window has the sets from "Big Fred's complete guide to plumbing", by Waiter.
- **By hand:** dispensers, ChemMasters, grinders, the hotplate, the centrifuge and the electrolysis unit work with the container you put in them. Jugs and beakers stand on the floor to pour, stir and shake.

![Following the flow of a build](docs/flow.webp)

## Run it

```
npm install
npm run dev      # sandbox with live reload
npm run build    # static site in dist/
npm test
```

## How it is put together

| Folder | What is in it |
|---|---|
| `src/engine` | The rules, ported from the game. Knows nothing about the page. |
| `src/ui` | Map, windows, flow, lessons and examples |
| `src/data/game.json` | Reagents, reactions, machines and texts, taken from the game by `gen/extract.py` |
| `src/assets` | Sprites, fonts and sounds, packed by `gen/assets.py` |
| `test/golden` | 201 layouts recorded in the real server. The engine has to match every one to the cent. |
| `test/bench.test.ts` | The machines that are worked by hand. No recording of the real game has them: the tests follow its code and data. |

The sandbox is the Build & Learn part of [Harry's Cheat Chem](https://mmacedok.github.io/ss14-chem-book/#/learn). Links open it at a lesson (`#l=loop`) or with a build (`#b=...`).

`python gen/plans.py recipes.json folder` works out how to make each chemical, and any group of 12 medicines, with plumbing. It looks for the smallest build of each, keeps the ones that run without a fault in the engine and draws them. SS14 Chem Solver shows them. `gen/shapes.json` keeps the builds already found: empty it to `{}` to search again.

To follow a new version of the game, set `SS14_ROOT` to its folder and run `python gen/extract.py` and `python gen/assets.py`.

To record the layouts again, apply `test/golden/recorder.patch` to a copy of the game, never to the game itself. Write the layouts with `node test/golden/scenarios.ts scenarios.json`, run the `PlumbingOracle` integration test, whose folder is set at the top of the file, and turn the result into `golden.json.gz` with `test/golden/import.ts`.

## Adding a build or a lesson

- Builds go in `src/ui/examples.ts`, with their author and a link, and a test in `test/examples.test.ts` that runs them.
- Lessons go in `src/ui/lessons.ts`. `test/lessons.test.ts` checks that each one can be finished with the pieces it offers.

## Credits

Unofficial fan project. Authors and licences of everything taken from the game are in [credits.html](credits.html) and `public/licenses`.
