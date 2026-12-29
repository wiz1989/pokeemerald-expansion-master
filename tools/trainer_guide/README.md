# Trainer Guide

A static web page that lists trainer teams by location.

## Update the data

```sh
make -j16 trainer-guide
```

This builds a separate export ROM, runs it in headless mGBA and writes `web/data/trainers.json`
and the trainer and Pokémon graphics in `web/data/images/`.

`config.json` lists:

- `maps`: the maps to include. `onlyTrainers` limits a map to matching trainer constants.
- `mandatory`: trainers who cannot be skipped. All others are shown as optional.
- `defaultSplit` and `splits`: how many level cap badges/flags are set when you reach a trainer
  (see `src/caps.c`). The page uses this unless you choose a level cap.
- `overworld`: overworld graphics for trainers who have no fitting map object.

## View the page

```sh
python3 -m http.server -d tools/trainer_guide/web 8000
```

Then open <http://localhost:8000>. Publish the contents of `web/` to host it, including the generated data.

## Current limits

- Rematches are not included.
- Natures which `trainers.party` does not set are shown as "Random", but the game still uses Hardy for them.
  Randomizing them in the game is planned after this tool is finished.
- Two-trainer double battles are not linked yet, so each trainer has its own Showdown export.
