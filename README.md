<div align="center">

# Harry's Toolbox

**Chemistry, Plumbing &amp; Atmospherics guides, calculators, and sandboxes for Space Station 14 (Starlight).**

### [Open Harry's Toolbox](https://mmacedok.github.io/ss14-chem-book/)

<a href="https://mmacedok.github.io/ss14-chem-book/"><img src="screenshots/toolbox.png" alt="Everything in the toolbox, for Chem and for Atmos" width="900"></a>

</div>

## How to use it

Pick **Chem**, **Atmos** or **Graytider's chem** on the first screen, and swap any time at the top of the page.

### Chemistry
1. Pick your beaker, type its size, or choose the least you want to make: 30u, 60u, 120u or 240u. **Ratios** shows every step in parts.
2. Search what you need: `bicaridine`, `burns`, `grenade`, `plasteel`.
3. Click it and follow the steps in order.

Some chemicals have more than one recipe: switch between them at the top of the page.

**Copy label** gives you a coloured name to paste into the hand labeler.

### Graytider's chem
For everyone chemistry won't let in: 114 things you can make from lockers, vending machines and plants, the useful ones first, with the tools you build yourself and where to find the rest.

### Atmospherics
1. Start in **Build &amp; Learn Atmos**: 12 guided lessons take you from breathable air and your first Distro/Waste line all the way to burn chambers, Frezon, and the Gas Condenser.
2. Browse **22 gases**, **26 Starlight gas reactions**, and **32 RPD pieces** with plain-English explanations.
3. Use **Calculators** for Ideal Gas Law (`PV = nRT`), Volumetric vs Molar mixers, and Gas Condenser yield (`0.2137 u/mol`).
4. Build and share **Community Atmos Builds** right in the sandbox.

## What's inside

| | | |
|:-:|---|---|
| <img src="docs/img/objects-specific-chemistry-beaker-beaker.png" width="24" alt=""> | **Dispenser only** | 25 chemicals the dispenser makes on its own, with the order to press |
| <img src="docs/img/objects-misc-books-book_icon.png" width="24" alt=""> | **Step by step** | 105 everything that needs several beakers, heat or other ingredients |
| <img src="docs/img/_starlight-structures-piping-plumbing-plumbers-reaction_chamber.png" width="24" alt=""> | **Plumbing** | the machines that make 123 chemicals by themselves, and the smallest build for any pick of 12 medicines |
| <img src="docs/img/_starlight-objects-tools-rpld-icon.png" width="24" alt=""> | **Build & Learn** | a plumbing sandbox with the game's machines and rules, the ones you work by hand included, and 19 lessons |
| <img src="docs/img/objects-weapons-grenades-grenade-icon.png" width="24" alt=""> | **Mixes** | 15 medical mixes and grenades |
| <img src="docs/img/objects-materials-sheets-other-plastic.png" width="24" alt=""> | **Items** | 51 plastic, gold bars, soap, foam, smoke and more |
| <img src="docs/img/structures-machines-grinder-grinder_beaker_attached.png" width="24" alt=""> | **Grinder** | 275 items you can grind or juice, with two-way search by item or reagent |
| <img src="docs/img/structures-machines-medical-centrifuge-base.png" width="24" alt=""> | **Centrifuge** | all 23 recipes that need spinning, with what a full vial gives |
| <img src="docs/img/objects-specific-chemistry-jug-icon_empty.png" width="24" alt=""> | **Jug mixing** | the dispenser's recipes as pours, with no machine |
| <img src="docs/img/structures-machines-mixer-mixer_empty.png" width="24" alt=""> | **Machines** | 28 machines: what each one does, how to get it and which recipes use it |
| <img src="docs/img/objects-power-light_bulb-normal.png" width="24" alt=""> | **Curiosities** | the strange things chemistry can do |

## Look around

<img src="screenshots/atmos.png" alt="Atmos: gases, reactions, shared builds and the Build & Learn sandbox" width="900">

<img src="screenshots/home.png" alt="The list of chemicals, by department" width="900">

<img src="screenshots/plumbing.png" alt="Plumbing for 123 chemicals, blueprints and the Build & Learn sandbox" width="900">

| Step by step | Items |
|:-:|:-:|
| <img src="screenshots/steps.png" alt="Haloperidol in three steps"> | <img src="screenshots/item.png" alt="How to make plastic sheets"> |

| Mixes | On a phone |
|:-:|:-:|
| <img src="screenshots/mix.png" alt="The Bullet Mix page" width="560"> | <img src="screenshots/phone.png" alt="Bicaridine on a narrow screen" width="220"> |

## Updating the recipes after a game update

The site is plain HTML, CSS and JavaScript in `docs/`, served by GitHub Pages.
You need Python 3.12 and a checkout of [Starlight](https://github.com/ss14Starlight/space-station-14).

```sh
pip install -r requirements.txt
SS14_RESOURCES=path/to/space-station-14/Resources python gen/build.py
node --test
```

After changing `docs/app.js` or `docs/style.css`, run `node stamp.js`.

To look at it locally, run `python -m http.server -d docs` and open http://localhost:8000.
`docs/build` (plumbing sandbox) and `gen/plumbing` (builds) come from `SS14-Plumbing`, and `docs/atmos` comes from `SS14-Atmos`: with those folders next to this one, run `python gen/sandbox.py`, `python gen/plumbing.py`, and `python gen/atmos.py` before `gen/build.py`.
After new pages or signs, run `python gen/fonts.py` (it needs `pip install fonttools brotli`): it cuts the fonts in `gen/fonts` down to the letters the site uses.
`gen/extras.json` (the curiosities) is not generated: check it against the game after big updates.

## Feedback

The **Feedback** button on the site sends a message without leaving it. The owner reads them at `inbox.html`, with a key.
Behind it is `feedback/`, a Cloudflare Pages project with a D1 database. To publish a change to it:

```sh
cd feedback
npx wrangler pages deploy
```

## Credits

Unofficial fan project. Game, sprite, font and cookbook credits are on [the credits page](https://mmacedok.github.io/ss14-chem-book/credits.html).
