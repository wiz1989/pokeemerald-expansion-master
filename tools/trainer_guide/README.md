# Trainer Guide

A static web page that lists trainer teams by location, with locations ordered alphabetically.

## Update the data

```sh
make -j16 trainer-guide
```

This builds a separate export ROM, runs it in headless mGBA and writes `web/data/trainers.json`
and the trainer and Pokémon graphics in `web/data/images/`.

For a quick repeat when nothing affecting the export has changed:

```sh
make -j16 trainer-export fast
```

Fast mode reuses trainer teams when the ROM, export tools and cached output are unchanged.
It updates metadata and exports newly discovered trainers, but does not generate or check images;
some pictures may be missing or outdated until a full export.
Changes to shared dependencies trigger a full export. In particular, editing even one trainer
currently triggers a full export: trainer data can affect compiled addresses and the game uses
party data to determine Pokémon personalities. Run `trainer-export` without `fast` to force a
fresh export.

`config.json` lists:

- `includeAllMaps`: discover trainers in all map scripts. If false, `maps` controls the included maps;
  `onlyTrainers` limits a map to matching trainer constants.
- `excludeMaps` and `excludeTrainers`: map-name patterns and trainer IDs to omit, including known
  postgame encounters and battle facilities.
- `mandatory` and `optional`: reviewed trainer ID patterns. Unlisted trainers have unknown status.
- `overworld`: trainer ID patterns and overworld graphics for trainers who have no fitting map object.

## View the page

```sh
python3 -m http.server -d tools/trainer_guide/web 8000
```

Then open <http://localhost:8000>. Select your current level cap when Level Caps are enabled.
Publish the contents of `web/` to host it, including the generated data.

## Current limits

- Rematch battle commands are not included; later encounters declared as normal battles may appear.
- Only battles directly declared in map scripts are discovered; dynamically generated encounters and
  battles declared elsewhere need additional handling, except Gabby & Ty's first four battles.
- Grunt pools show every possible species and evolution, not a sampled team.
- Split evolution variants for other trainers are sampled rather than exhaustive.
- Story encounters may need an `overworld` override if their battle script is not linked to a map object.
- Natures which `trainers.party` does not set are shown as "Random", but the game still uses Hardy for them.
  Randomizing them in the game is planned after this tool is finished.
- Two-trainer double battles are not linked yet, so each trainer has its own Showdown export.
