# Harry's Cheat Chem

Chemistry recipes for Space Station 14 (Starlight), for any container size:
dispenser recipes, step by step guides, mixes, items you can make with chemistry, and curiosities.

**https://mmacedok.github.io/ss14-chem-book/**

The site is plain HTML, CSS and JavaScript in `docs/`, served by GitHub Pages.

## Updating the recipes after a game update

Needs Python 3.12 and a checkout of [Starlight](https://github.com/ss14Starlight/space-station-14).

```sh
pip install -r requirements.txt
SS14_RESOURCES=path/to/space-station-14/Resources python gen/build.py
node --test
```

To look at it locally: `python -m http.server -d docs` and open http://localhost:8000.

`gen/extras.json` (the curiosities) is not generated: check it against the game after big updates.

## Credits

Unofficial fan project. See [the credits page](https://mmacedok.github.io/ss14-chem-book/credits.html) for the
game, sprite, font and cookbook credits.
