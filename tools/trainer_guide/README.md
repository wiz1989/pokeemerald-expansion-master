# Trainer Guide

A static web page that lists trainer teams by location, with locations ordered alphabetically.
Omitted trainer Pokémon natures are shown as "Random"; explicitly specified natures are shown by name.
Showdown imports use a neutral nature when the nature is omitted.
Abilities explicitly specified in trainer parties are shown and included in Showdown exports.
Otherwise the guide shows possible abilities and omits the ability from the export; the destination
tool may require the player to choose one.
Pokémon cards show species types, and move cells use their base type's color. Hidden Power uses
its IV-derived type instead. Some other moves can change type during battle.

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
Changes to party-generation dependencies or the party exporter trigger a full export. Other metadata
changes refresh only boss, Elite Four, champion, partner and Petalburg Gym entries. In particular, editing even one trainer
currently triggers a full export: trainer data can affect compiled addresses and the game uses
party data to determine Pokémon personalities. Run `trainer-export` without `fast` to force a
fresh export.

`config.json` lists:

- `includeAllMaps`: discover trainers in all map scripts. If false, `maps` controls the included maps;
  `onlyTrainers` limits a map to matching trainer constants.
- `excludeMaps` and `excludeTrainers`: map-name patterns and trainer IDs to omit, including known
  postgame encounters and battle facilities.
- `mandatory` and `optional`: reviewed trainer ID patterns. Unlisted trainers have unknown status.
  These classifications are retained in the data but are not currently displayed.
- `linkedDoubles` and `optionalDoubles`: pairs of map object script labels. Optional doubles
  have separate singles and double views; the other pairs are shown as doubles.
- `multiBattle`: the Mossdeep Space Center battle script and participant object scripts.
- `overworld`: trainer ID patterns and overworld graphics for trainers who have no fitting map object.

## View the page

```sh
python3 -m http.server -d tools/trainer_guide/web 8000
```

Then open <http://localhost:8000>. Select your current level cap when Level Caps are enabled.
**Streamer mode** hides the controls and shows only the first matching trainer entry in a narrow,
larger-text layout; linked battles keep both trainers. The toggle below the trainer returns to the normal view.
Set filters and variant choices before switching modes.

## Follow the game in mGBA

The page can select the player's current location automatically. Players get these steps from
`web/connect.html`, which the page links as **How to connect**:

1. Download `trainer_guide.lua` from the page.
2. In mGBA 0.10 or newer, load the game and then the script under
   **Tools > Scripting > File > Load script**. mGBA 0.11 can also load it automatically for every game
   under **File > Edit autorun scripts** in the scripting window.
3. Tick **Follow mGBA** on the page. The browser may ask for permission to connect to this device.

While following, trainers on the player's current map are listed closest first, including supported
scripted encounters measured from their trigger tiles. With a compatible ROM and script, the active
trainer battle appears first. Location, name and battle filters still apply. **Hide defeated** removes
beaten trainers, except during their active battle. **Use game settings** takes the location and the
current run settings from the game. **Show active rules** replaces the possible rules on the active
trainer's entry with the current rules during battle, highlighted in both layouts and bold in streamer
mode. Unrevealed rules appear as `???` until the game reveals them, using the same logic as the
battle debug menu. Other entries continue to show their possible rules. Banned Type and Banned Move Type show their
selected type once the game has chosen it; until then the guide displays "not selected yet". Reading
the type does not cause the game to choose it earlier.
If `REROLL_EACH_BATTLE` is enabled, non-debug types are unavailable because the game rerolls
them on each lookup.

The script listens on `127.0.0.1:8765` and reports only the game version, ROM and script revisions, the player's position, the
settings which affect trainers, which trainers are defeated, active trainer IDs, battle rules and banned types. It finds them through
`src/trainer_guide_header.c`, so ROMs built without that file are not supported. Header revision 0 only
reports position; revision 1 also reports settings and defeated trainers. Active-battle detection requires
header revision 2 and the updated script. Active rules require header revision 5 and script revision 5
so hidden rules are not exposed; older ROMs and scripts can still support proximity sorting but cannot
show active rules in the current guide. mGBA must
keep running while the browser has focus, so turn off any option that pauses it when inactive.

## Publish the page

`.github/workflows/trainer_guide.yml` builds the game, runs a full export and deploys the page to
GitHub Pages. The generated data is not committed. Set this up once in the repository settings:

1. Under **Pages**, set the source to **GitHub Actions**.
2. Under **Environments > github-pages**, add a deployment tag rule for `guide-v*`.

Then publish the current commit with a new tag:

```sh
git tag guide-v1
git push wiz1989 guide-v1
```

Each deployment replaces the published page, so only the latest version is available.

The Mossdeep Space Center entry shows Steven's team separately from the opposing team.
His levels are fixed by the game, and Bosses+ selects his harder team.

## Current limits

- Rematch battle commands are not included; later encounters declared as normal battles may appear.
- Only battles directly declared in map scripts are discovered; dynamically generated encounters and
  battles declared elsewhere need additional handling, except Gabby & Ty's battles and
  the Mossdeep Space Center multi battle.
- Grunt pools show every possible species and evolution, not a sampled team.
- Paired grunts show individual Pokémon exports, not a randomly assembled full-team export.
- Split evolution variants for other trainers are sampled rather than exhaustive.
- Story encounters may need an `overworld` override if their battle script is not linked to a map object.
- Trigger proximity follows local script branches to the first trainer battle without evaluating their
  conditions. Encounters reached through unsupported script commands or other maps may need manual lookup.
- Only the configured trainer pairs are linked; the game can also pair other trainers who see the player
  at the same time.
