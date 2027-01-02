"use strict";

const STAT_NAMES = ["HP", "Atk", "Def", "SpA", "SpD", "Spe"];

const locationSelect = document.getElementById("location");
const genderSelect = document.getElementById("gender");
const starterSelect = document.getElementById("starter");
const capSelect = document.getElementById("cap");
const levelCapsBox = document.getElementById("levelCaps");
const harderTrainersBox = document.getElementById("harderTrainers");
const bossUpgradeBox = document.getElementById("bossUpgrade");
const lilycoveRivalBox = document.getElementById("lilycoveRival");
const battleSelect = document.getElementById("battle");
const searchInput = document.getElementById("search");
const trainerList = document.getElementById("trainers");
const followBox = document.getElementById("follow");
const liveStatus = document.getElementById("liveStatus");
const useGameBox = document.getElementById("useGame");
const hideDefeatedBox = document.getElementById("hideDefeated");
const showActiveRulesBox = document.getElementById("showActiveRules");
const runControls = document.getElementById("runControls");
const streamerMode = document.getElementById("streamerMode");

streamerMode.addEventListener("change", () => {
    document.body.classList.toggle("streamer-mode", streamerMode.checked);
});

// Describe the playthrough, so they are remembered or read from the game.
const runInputs = [genderSelect, starterSelect, capSelect, levelCapsBox, harderTrainersBox, bossUpgradeBox,
                   lilycoveRivalBox];

// Served by trainer_guide.lua inside mGBA.
const LIVE_URL = "http://127.0.0.1:8765/";

// The last answer from a running game while following it
let live = null;
let ruleNames = null;
let typeNames = null;

function revealSafeRules(game) {
    return game?.scriptRevision >= 5 && game.romRevision >= 5 && game.rulesSupported === true;
}

function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

function image(source, className, alt) {
    const node = element("img", className);
    node.src = source;
    node.alt = alt;
    return node;
}

// "RustboroCity_Gym" -> "Rustboro City Gym", "Route104" -> "Route 104"
function mapName(map) {
    return map.replace(/_/g, " ").replace(/([a-z])([A-Z0-9])/g, "$1 $2");
}

function stats(values) {
    return values.map((value, i) => `${value} ${STAT_NAMES[i]}`).join(" / ");
}

// Odds in this battle. Trainer Pokémon can have other odds than wild ones of the same species.
function genderText(mon) {
    if (!mon.genders.length) return "Genderless";
    if (mon.genders.length > 1) return "50% ♂ / 50% ♀";
    return `100% ${mon.genders[0] === "F" ? "♀" : "♂"}`;
}

// Team in the Pokémon Showdown import format
function showdownExport(team) {
    return team.map(mon => {
        let species = (mon.showdownSpecies || mon.species).replace("♀", "-F").replace("♂", "-M");
        // Without a gender Showdown picks one itself.
        if (mon.genders.length === 1) species += ` (${mon.genders[0]})`;
        const lines = [
            mon.item ? `${species} @ ${mon.item}` : species,
        ];
        if (mon.abilityFixed) lines.push(`Ability: ${mon.ability}`);
        lines.push(`Level: ${mon.level}`);
        if (mon.evs.some(value => value > 0)) lines.push(`EVs: ${stats(mon.evs)}`);
        // Without a nature line Showdown uses a neutral nature.
        if (mon.nature) lines.push(`${mon.nature} Nature`);
        lines.push(`IVs: ${stats(mon.ivs)}`, ...mon.moves.map(move => `- ${move}`));
        return lines.join("\n");
    }).join("\n\n") + "\n";
}

function monDetails(mon) {
    const details = element("dl");
    const rows = [[mon.abilityFixed ? "Ability" : "Possible abilities",
                   mon.abilityFixed ? mon.ability : mon.abilities.join(" / ")],
                  ["Nature", mon.nature || "Random"], ["Gender", genderText(mon)],
                  ["Item", mon.item || "None"], ["IVs", stats(mon.ivs)]];
    if (mon.evs.some(value => value > 0)) rows.push(["EVs", stats(mon.evs)]);
    for (const [name, value] of rows) {
        const className = name === "IVs" ? "mon-ivs" : name === "Gender" ? "mon-gender" : "";
        if (name === "Possible abilities") {
            details.append(element("dt", "standard-ability-label", name),
                           element("dt", "streamer-only", "Abilities"));
        } else {
            details.append(element("dt", className, name));
        }
        const valueClass = name === "Ability" || name === "Possible abilities" ? "mon-ability" : className;
        details.append(element("dd", valueClass, value));
    }

    const moves = element("ul", "moves");
    for (const [index, move] of mon.moves.entries()) {
        const cell = element("li", "", move);
        cell.dataset.type = mon.moveTypes[index].toLowerCase();
        cell.title = `${mon.moveTypes[index]} type`;
        moves.append(cell);
    }
    return [details, moves];
}

// A party slot with several variants is decided randomly in every battle.
// team[slot] holds the variant which the Showdown export uses.
function monCard(variants, team, slot) {
    const card = element("article", "mon");

    const show = mon => {
        team[slot] = mon;
        const title = element("h3", "", mon.species);
        title.append(element("span", "level", `Lv. ${mon.level}`));
        card.replaceChildren(image(mon.pic, "sprite", ""), title);
        const types = element("p", "species-types");
        for (const type of mon.types) {
            const badge = element("span", "type-badge", type);
            badge.dataset.type = type.toLowerCase();
            types.append(badge);
        }
        card.append(types);
        if (variants.length > 1) {
            const sameSpecies = variants.every(variant => variant.species === variants[0].species);
            const choices = element("p", "variants", sameSpecies ? "Variant: " : "Random: ");
            for (const [index, variant] of variants.entries()) {
                const label = sameSpecies
                    ? (variant.abilityFixed ? `${index + 1}: ${variant.ability}` : `Variant ${index + 1}`)
                    : variant.species;
                const button = element("button", "", label);
                button.type = "button";
                button.setAttribute("aria-pressed", variant === mon);
                button.addEventListener("click", () => show(variant));
                choices.append(button);
            }
            card.append(choices);
            const names = [...new Set(variants.map(variant => variant.species))];
            card.append(element("p", "streamer-only hint", names.length > 1
                ? `Possible species: ${names.join(" / ")}`
                : "Other variants are available in standard mode."));
        }
        card.append(...monDetails(mon));
    };

    show(variants[0]);
    return card;
}

function exportControls(team, label = "Copy Showdown export") {
    const container = element("div", "export");
    const button = element("button", "", label);
    const text = element("textarea");
    button.type = "button";
    text.readOnly = true;
    text.rows = 12;
    text.hidden = true;

    button.addEventListener("click", async () => {
        const output = showdownExport(team);
        try {
            await navigator.clipboard.writeText(output);
            text.hidden = true;
            button.textContent = "Copied!";
        } catch {
            // No clipboard access, e.g. on a page served over plain HTTP
            text.value = output;
            text.hidden = false;
            text.select();
            button.textContent = "Copy the text below";
        }
        setTimeout(() => button.textContent = label, 2000);
    });

    container.append(button, text);
    return container;
}

function gruntPool(slots, message = "Grunt single battles will always randomize three party members out of the shown pool.") {
    const container = element("div", "grunt-pool");
    const choices = element("p", "variants", "Possible species: ");
    const species = element("p", "streamer-only hint",
        `Possible species: ${slots.map(variants => variants[0].species).join(" / ")}`);
    const layout = element("div", "grunt-layout");
    const detail = element("div");
    const team = [];
    const buttons = [];

    const show = index => {
        buttons.forEach((button, i) => button.setAttribute("aria-pressed", i === index));
        detail.replaceChildren(monCard(slots[index], team, 0), exportControls(team, "Copy Pokémon Showdown export"));
    };
    slots.forEach((variants, index) => {
        const button = element("button", "", variants[0].species);
        button.type = "button";
        button.addEventListener("click", () => show(index));
        buttons.push(button);
        choices.append(button);
    });
    layout.append(detail, element("p", "hint", message));
    container.append(choices, species, layout);
    show(0);
    return container;
}

function updateRules(section) {
    if (!section.rulesHint) return;
    const active = showActiveRulesBox.checked && ruleNames && revealSafeRules(live)
        && section.trainerNumbers.some(number => live.activeTrainers?.includes(number));
    const waiting = active && !Array.isArray(live.activeRules);
    const rules = active && !waiting ? live.activeRules.map(id => {
        if (id === null) return "???";
        const name = ruleNames[id] || `Battle Rule ${id}`;
        // BATTLERULE_BANNEDTYPE and BATTLERULE_BANNEDMOVETYPE.
        const typeKey = { 1: "species", 2: "move" }[id];
        if (!typeKey || !live.activeRuleTypes) return name;
        const type = live.activeRuleTypes[typeKey];
        if (type === null) return `${name} (not selected yet)`;
        if (type === false || type === undefined) return `${name} (type unavailable)`;
        return `${name} ${typeNames?.[type] || `Type ${type}`}`;
    }) : active ? [] : section.possibleRules;
    const hidden = !active && !rules.length;
    const className = active ? "active-rules" : "hint";
    const text = waiting ? "Active Battle rules: Waiting for game…"
        : active ? `Active Battle rules: ${rules.join(", ") || "None"}`
        : (rules.length === 1 ? "Battle rule: " : "Possible Battle rules: ") + rules.join(", ");
    if (section.rulesHint.hidden !== hidden) section.rulesHint.hidden = hidden;
    if (section.rulesHint.className !== className) section.rulesHint.className = className;
    if (section.rulesHint.textContent !== text) section.rulesHint.textContent = text;
}

function rulesHint(section, rules) {
    section.possibleRules = rules;
    section.rulesHint = element("p");
    updateRules(section);
    return section.rulesHint;
}

// Must match scenario_key() in export.py.
function scenarioKey(split) {
    // The Lilycove rival only matters for harder trainers.
    const lilycoveRival = harderTrainersBox.checked && lilycoveRivalBox.checked;
    const key = [levelCapsBox.checked, harderTrainersBox.checked, bossUpgradeBox.checked, lilycoveRival]
        .map(Number).join("");
    return levelCapsBox.checked ? `${key}-${split}` : key;
}

function trainerSection(trainer, location, levelCaps, battles = [trainer], selectedPlaces = null, hasFinalRematch = false) {
    const section = element("section", "trainer");
    const header = element("div", "trainer-header");
    const pictures = element("div", "trainer-pictures");
    const places = selectedPlaces || trainer.places.filter(p => p.location === location);
    section.places = places;
    section.trainerNumbers = [trainer.number];
    pictures.append(image(trainer.pic, "portrait", ""));
    for (const place of places) {
        if (place.sprite) pictures.append(image(place.sprite, "overworld", "Overworld sprite"));
    }
    header.append(pictures);

    const split = capSelect.value === "" ? null : Number(capSelect.value);

    const info = element("div", "trainer-info");
    const title = element("h2", "", `${trainer.class} ${trainer.name}`);
    if (trainer.double) title.append(element("span", "badge", "Double battle"));
    const maps = new Set(places.map(p => mapName(p.map)));
    const cap = !levelCapsBox.checked ? "Level caps off" :
        split === null ? "Level cap not set" : `Level cap ${levelCaps[split]}`;
    info.append(title,
        element("span", "badge streamer-only streamer-battle-type", trainer.double ? "Double battle" : "Single battle"),
        element("p", "map", `${[...maps].join(", ")} · ${cap}`));
    header.append(info);
    section.append(header);

    if (trainer.gabbyBattle) {
        const choices = element("p", "variants", "Battle: ");
        for (const battle of battles) {
            const label = battle.gabbyBattle <= 3 ? "First Battle" :
                battle.gabbyBattle === 6 && hasFinalRematch ? "Final Rematch" : "Rematch";
            const button = element("button", "", label);
            button.type = "button";
            button.setAttribute("aria-pressed", battle === trainer);
            button.addEventListener("click", () => {
                const replacement = trainerSection(battle, location, levelCaps, battles, null, hasFinalRematch);
                replacement.order = section.order;
                section.replaceWith(replacement);
            });
            choices.append(button);
        }
        section.append(choices);
    }

    if (levelCapsBox.checked && split === null) {
        section.append(rulesHint(section, []));
        section.append(element("p", "warning", "Choose your current level cap to see this team."));
        return section;
    }

    const selectedTeam = trainer.teams[trainer.scenarios[scenarioKey(split)]];
    section.append(rulesHint(section, selectedTeam.rules || []));
    const { party: slots, randomSpecies } = selectedTeam;
    if (randomSpecies) {
        section.append(gruntPool(slots));
        return section;
    }

    const team = [];
    const party = element("div", "party");
    party.append(...slots.map((variants, slot) => monCard(variants, team, slot)));
    section.append(party, exportControls(team));
    return section;
}

function linkedBattleSection(link, trainers, partner, levelCaps) {
    const section = element("section", "trainer");
    const header = element("div", "trainer-header");
    const pictures = element("div", "trainer-pictures");
    section.places = [];
    section.trainerNumbers = trainers.map(trainer => trainer.number);
    for (const [index, trainer] of trainers.entries()) {
        pictures.append(image(trainer.pic, "portrait", ""));
        const place = trainer.places.find(p => p.script === link.scripts[index] && p.map === link.map);
        section.places.push(place);
        if (place.sprite) pictures.append(image(place.sprite, "overworld", "Overworld sprite"));
    }
    header.append(pictures);
    const info = element("div", "trainer-info");
    const title = element("h2", "", trainers.map(t => `${t.class} ${t.name}`).join(" & "));
    title.append(element("span", "badge", "Two-trainer battle"));
    const split = capSelect.value === "" ? null : Number(capSelect.value);
    const cap = !levelCapsBox.checked ? "Level caps off" :
        split === null ? "Level cap not set" : `Level cap ${levelCaps[split]}`;
    const streamBattleType = element("span", "badge streamer-only streamer-battle-type");
    info.append(title, streamBattleType, element("p", "map", `${mapName(link.map)} · ${cap}`));
    if (partner) info.append(element("p", "", `Your ally: ${partner.name}`));
    header.append(info);
    section.append(header);

    const activeOpponents = live?.activeTrainers || [];
    const activeSingle = activeOpponents.length === 1 && section.trainerNumbers.includes(activeOpponents[0]);
    let mode = link.optional && (battleSelect.value === "single" || (activeSingle && battleSelect.value !== "double"))
        ? "single" : "double";
    const content = element("div");
    const choices = element("p", "variants", "Battle: ");
    const buttons = [];

    const show = () => {
        streamBattleType.textContent = mode === "double" ? "Two-trainer battle" : "Single battles";
        buttons.forEach(([button, value]) => button.setAttribute("aria-pressed", value === mode));
        content.replaceChildren();
        if (levelCapsBox.checked && split === null) {
            content.append(rulesHint(section, []));
            content.append(element("p", "warning", "Choose your current level cap to see these teams."));
            return;
        }

        const key = scenarioKey(split);
        const parties = trainers.map(trainer => mode === "double"
            ? trainer.pairedTeams[trainer.pairedScenarios[key]]
            : trainer.teams[trainer.scenarios[key]]);
        const rules = [];
        for (const party of parties) {
            for (const rule of party.rules || []) {
                if (!rules.includes(rule)) rules.push(rule);
            }
        }
        content.append(rulesHint(section, rules));
        const sharedPool = mode === "double" && parties.every(team => team.randomSpecies)
            && JSON.stringify(parties[0].party) === JSON.stringify(parties[1].party);
        if (mode === "double" && !sharedPool && parties.every(team => team.randomSpecies)) {
            content.append(element("p", "hint",
                "Grunt double battles will always randomize four party members out of the shown pools."));
        }
        const combined = [];
        for (const [index, trainer] of trainers.entries()) {
            if (sharedPool && index === 1) continue;
            const block = element("div", "linked-party");
            block.append(element("h3", "", sharedPool ? "Both grunts" : `${trainer.class} ${trainer.name}`));
            const { party: slots, randomSpecies } = parties[index];
            if (randomSpecies) {
                let message;
                if (mode === "single") {
                    message = "Grunt single battles will always randomize three party members out of the shown pool.";
                } else if (sharedPool) {
                    message = "Grunt double battles will always randomize four party members out of the shown pool.";
                } else {
                    message = "This grunt contributes two randomized party members from the shown pool.";
                }
                block.append(gruntPool(slots, message));
            } else {
                const team = mode === "double" ? combined : [];
                const offset = team.length;
                const party = element("div", "party");
                party.append(...slots.map((variants, slot) => monCard(variants, team, offset + slot)));
                block.append(party);
                if (mode === "single") block.append(exportControls(team));
            }
            content.append(block);
        }
        if (mode === "double" && combined.length) {
            const label = parties.some(team => team.randomSpecies)
                ? "Copy known opponent Pokémon" : "Copy combined Showdown export";
            content.append(exportControls(combined, label));
        }
        if (partner) {
            const block = element("div", "linked-party");
            block.append(element("h3", "", `Your ally: ${partner.name}`),
                image(partner.pic, "portrait", "Steven"));
            const allyPlace = partner.places.find(p => p.map === link.map);
            if (allyPlace && allyPlace.sprite) block.append(image(allyPlace.sprite, "overworld", "Overworld sprite"));
            const team = [];
            const party = element("div", "party");
            const slots = partner.pairedTeams[partner.pairedScenarios[key]].party;
            party.append(...slots.map((variants, slot) => monCard(variants, team, slot)));
            block.append(party, exportControls(team, "Copy ally Showdown export"));
            content.append(block);
        }
    };

    if (link.optional) {
        for (const [value, label] of [["single", "Singles"], ["double", "Double"]]) {
            const button = element("button", "", label);
            button.type = "button";
            button.addEventListener("click", () => { mode = value; show(); });
            buttons.push([button, value]);
            choices.append(button);
        }
        section.append(choices);
    }
    section.append(content);
    show();
    return section;
}

// The rival is the character the player did not pick.
function isPlayersRival(rival) {
    const name = { BOY: "MAY", GIRL: "BRENDAN" }[genderSelect.value];
    return rival.name === name && rival.starter === starterSelect.value;
}

function matchesFilters(trainer) {
    if (battleSelect.value && trainer.double !== (battleSelect.value === "double")) return false;
    const search = searchInput.value.trim().toLowerCase();
    return `${trainer.class} ${trainer.name}`.toLowerCase().includes(search);
}

// One hex byte per eight trainers, lowest bit first
function isDefeated(trainer) {
    if (!hideDefeatedBox.checked || !live?.defeated) return false;
    if (live.activeTrainers?.includes(trainer.number)) return false;
    const byte = parseInt(live.defeated.substr((trainer.number >> 3) * 2, 2), 16);
    return (byte & (1 << (trainer.number & 7))) !== 0;
}

// Locks what the game decides once the game has reported it. Until then, and with ROMs which do not
// report settings, the controls stay usable.
function updateControls() {
    const available = followBox.checked && Boolean(live?.settings);
    const locked = available && useGameBox.checked;
    useGameBox.disabled = !available;
    hideDefeatedBox.disabled = !available;
    showActiveRulesBox.disabled = !followBox.checked || !revealSafeRules(live) || !ruleNames;
    runControls.disabled = locked;
    locationSelect.disabled = locked;
    return locked;
}

function applyGameSettings(data) {
    if (!updateControls()) {
        restoreRunSettings();
        return;
    }
    const settings = live.settings;
    genderSelect.value = settings.gender;
    starterSelect.value = settings.starter || "";
    capSelect.value = String(settings.split);
    for (const box of [levelCapsBox, harderTrainersBox, bossUpgradeBox, lilycoveRivalBox]) {
        box.checked = settings[box.id];
    }
    const section = data.maps[`${live.mapGroup}.${live.mapNum}`];
    locationSelect.value = data.locations.some(location => location.id === section) ? section : "";
}

// Brings back the choices made by hand.
function restoreRunSettings() {
    for (const input of runInputs) {
        const saved = localStorage.getItem(input.id);
        if (input.type === "checkbox") {
            input.checked = saved === null ? input.defaultChecked : saved === "true";
        } else {
            input.value = saved || "";
        }
    }
}

// Puts the active battle first, then the closest trainers. Moving sections preserves their selections.
function sortByDistance(data) {
    const map = live && data.mapNames[`${live.mapGroup}.${live.mapNum}`];
    const distance = section => {
        if (!section.places) return -1; // Messages stay on top.
        if (section.trainerNumbers?.some(number => live?.activeTrainers?.includes(number))) return -0.5;
        return Math.min(...section.places.flatMap(place => {
            if (place.map !== map) return [Infinity];
            return [place, ...(place.triggers || [])].map(point => point.x !== null
                ? Math.abs(point.x - live.x) + Math.abs(point.y - live.y) : Infinity);
        }));
    };
    const current = [...trainerList.children];
    const sorted = [...current].sort((a, b) => distance(a) - distance(b) || a.order - b.order);
    if (sorted.some((section, i) => section !== current[i])) trainerList.append(...sorted);
}

function render(data) {
    const locked = updateControls();
    capSelect.disabled = !levelCapsBox.checked;
    lilycoveRivalBox.disabled = !harderTrainersBox.checked;

    const location = locationSelect.value;
    if (!location) {
        const hint = locked ? "No trainers in your current area." : "Choose a location to see its trainers.";
        trainerList.replaceChildren(element("p", "hint", hint));
        return;
    }

    const byId = new Map(data.trainers.map(trainer => [trainer.id, trainer]));
    const links = data.linkedBattles.filter(link => link.location === location);
    const byScript = new Map(links.flatMap(link => link.scripts.map(script => [script, link])));
    const visited = new Set();
    const trainers = data.trainers.filter(t => !t.partner && t.places.some(p => p.location === location));
    const visible = trainers.filter(t => !t.rival || isPlayersRival(t.rival));
    const hasFinalRematch = trainers.some(t => t.gabbyBattle === 4 || t.gabbyBattle === 5);
    const gabbyBattles = visible.filter(t => t.gabbyBattle && matchesFilters(t) && !isDefeated(t))
        .sort((a, b) => a.gabbyBattle - b.gabbyBattle);
    const selectedGabby = gabbyBattles.find(t => live?.activeTrainers?.includes(t.number)) || gabbyBattles[0];
    const sections = [];
    for (const trainer of visible) {
        const places = trainer.places.filter(p => p.location === location);
        for (const place of places) {
            const link = byScript.get(place.script);
            if (!link || visited.has(link)) continue;
            visited.add(link);
            const pair = link.trainers.map(id => byId.get(id));
            const partner = link.partner ? byId.get(link.partner) : null;
            const search = searchInput.value.trim().toLowerCase();
            const matchesName = [...pair, ...(partner ? [partner] : [])]
                .some(t => `${t.class} ${t.name}`.toLowerCase().includes(search));
            const matchesBattle = battleSelect.value !== "single" || link.optional;
            if (matchesName && matchesBattle && !pair.every(isDefeated)) {
                sections.push(linkedBattleSection(link, pair, partner, data.levelCaps));
            }
        }
        const unlinked = places.filter(place => !byScript.has(place.script));
        if (unlinked.length && matchesFilters(trainer) && !isDefeated(trainer)
                && (!trainer.gabbyBattle || trainer === selectedGabby)) {
            sections.push(trainerSection(trainer, location, data.levelCaps,
                trainer.gabbyBattle ? gabbyBattles : [trainer], unlinked, hasFinalRematch));
        }
    }
    if (trainers.some(t => t.rival && matchesFilters(t) && !isDefeated(t))
            && !(genderSelect.value && starterSelect.value)) {
        sections.unshift(element("p", "warning",
            "You can meet your rival here. Choose your character and starter to see the team."));
    }
    if (!sections.length) sections.push(element("p", "hint", "No trainers here match these filters."));
    sections.forEach((section, order) => section.order = order);
    trainerList.replaceChildren(...sections);
    sortByDistance(data);
}

// Selects the player's location whenever it changes, so a manual choice stays until the player moves on.
// With "Use game settings" the location and the run settings always match the game.
function followGame(data) {
    let lastSection = null;
    let lastProgress = null;
    let timer;
    let session = 0;
    const specialNumbers = new Set(data.trainers
        .filter(t => t.gabbyBattle || data.linkedBattles.some(link => link.optional && link.trainers.includes(t.id)))
        .map(t => t.number));

    function show(game) {
        const section = data.maps[`${game.mapGroup}.${game.mapNum}`];
        const known = data.locations.some(location => location.id === section);
        // Only redraw for changes which affect the list, so selections in it are kept.
        const progress = JSON.stringify([useGameBox.checked && game.settings,
                                         hideDefeatedBox.checked && game.defeated,
                                         (hideDefeatedBox.checked || game.activeTrainers?.some(n => specialNumbers.has(n)))
                                             && game.activeTrainers]);
        live = game;
        updateControls();
        if (section !== lastSection || progress !== lastProgress) {
            if (section !== lastSection) locationSelect.value = known ? section : "";
            lastSection = section;
            lastProgress = progress;
            applyGameSettings(data);
            render(data);
        } else {
            sortByDistance(data);
        }
        for (const trainer of trainerList.children) updateRules(trainer);

        let status = known ? "Connected." : "Connected. No trainers in your current area.";
        if (!game.settings) status += " Game settings and defeated trainers need a newer ROM.";
        if (!revealSafeRules(game)) {
            status += game.scriptRevision >= 5 && game.romRevision < 5
                ? " Active rules need a newer ROM that respects hidden rules."
                : " Active rules need an updated ROM and Lua script that respect hidden rules.";
        } else if (showActiveRulesBox.checked) {
            if (!typeNames) status += " Banned rule types need updated trainer data.";
        }
        if (!ruleNames) status += " Active rules need updated trainer data.";
        if (game.version !== data.gameVersion) {
            status += ` Your game is version ${game.version}, this guide is for ${data.gameVersion}.`;
        }
        return status;
    }

    function clearLive() {
        if (!live) return;
        live = null;
        lastSection = null;
        lastProgress = null;
        restoreRunSettings();
        render(data);
    }

    async function poll(current) {
        let status;
        try {
            const response = await fetch(LIVE_URL, { cache: "no-store", signal: AbortSignal.timeout(3000) });
            const game = await response.json();
            if (current !== session) return;
            // Older versions of the script may report a position before the guide state is ready.
            if (game.game && !(game.romRevision >= 1 && !game.settings)) {
                status = show(game);
            } else {
                clearLive();
                status = game.reason === "unsupported"
                    ? "This ROM does not support live mode. Use a newer release."
                    : "Connected, waiting for your save to load.";
            }
        } catch {
            if (current !== session) return;
            clearLive();
            status = "No answer from mGBA. Is the script loaded and the game running?";
        }
        // Only write changes, so screen readers are not interrupted every second.
        if (liveStatus.textContent !== status) liveStatus.textContent = status;
        timer = setTimeout(poll, 1000, current);
    }

    function toggle() {
        session++;
        clearTimeout(timer);
        lastSection = null;
        live = null;
        if (!followBox.checked) restoreRunSettings();
        liveStatus.textContent = followBox.checked ? "Connecting…" : "";
        render(data);
        if (followBox.checked) poll(session);
    }

    for (const box of [followBox, useGameBox, hideDefeatedBox, showActiveRulesBox]) {
        box.checked = localStorage.getItem(box.id) === "true";
        box.addEventListener("change", () => localStorage.setItem(box.id, box.checked));
    }
    followBox.addEventListener("change", toggle);
    useGameBox.addEventListener("change", () => {
        applyGameSettings(data);
        render(data);
    });
    hideDefeatedBox.addEventListener("change", () => render(data));
    showActiveRulesBox.addEventListener("change", () => {
        for (const trainer of trainerList.children) updateRules(trainer);
    });
    toggle();
}

// The order matches the level caps in the data.
function capLabel(cap, index, count) {
    if (index === 0) return `Lv. ${cap} (before the first rival)`;
    if (index === 1) return `Lv. ${cap} (Roxanne split)`;
    if (index === 2) return `Lv. ${cap} (Brawly split)`;
    if (index === 3) return `Lv. ${cap} (Wattson split)`;
    if (index === 4) return `Lv. ${cap} (Flannery split)`;
    if (index === 5) return `Lv. ${cap} (Norman split)`;
    if (index === 6) return `Lv. ${cap} (Winona split)`;
    if (index === 7) return `Lv. ${cap} (Tate&Liza split)`;
    if (index === 8) return `Lv. ${cap} (Juan split)`;
    if (index === 9) return `Lv. ${cap} (E4 split)`;
    if (index === count - 1) return `Lv. ${cap} (Postgame)`;
}

async function start() {
    const response = await fetch("data/trainers.json", { cache: "no-cache" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    ruleNames = data.ruleNames;
    typeNames = data.typeNames;

    document.getElementById("scenario").textContent = `Game version ${data.gameVersion}`;
    for (const location of data.locations.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))) {
        locationSelect.add(new Option(location.name, location.id));
    }
    locationSelect.disabled = false;
    data.levelCaps.forEach((cap, index) =>
        capSelect.add(new Option(capLabel(cap, index, data.levelCaps.length), index)));

    for (const input of runInputs) {
        const property = input.type === "checkbox" ? "checked" : "value";
        input.addEventListener("change", () => {
            localStorage.setItem(input.id, input[property]);
            render(data);
        });
    }
    restoreRunSettings();
    for (const input of [locationSelect, battleSelect]) {
        input.addEventListener("change", () => render(data));
    }
    searchInput.addEventListener("input", () => render(data));
    followGame(data);
}

start().catch(error => {
    trainerList.replaceChildren(element("p", "warning", `Could not load the trainer data (${error.message}).`));
});
