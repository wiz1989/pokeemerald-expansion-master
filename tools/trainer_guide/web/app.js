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

// Served by trainer_guide.lua inside mGBA.
const LIVE_URL = "http://127.0.0.1:8765/";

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
            `Ability: ${mon.ability}`,
            `Level: ${mon.level}`,
        ];
        if (mon.evs.some(value => value > 0)) lines.push(`EVs: ${stats(mon.evs)}`);
        // Without a nature line Showdown uses a neutral nature.
        if (mon.nature) lines.push(`${mon.nature} Nature`);
        lines.push(`IVs: ${stats(mon.ivs)}`, ...mon.moves.map(move => `- ${move}`));
        return lines.join("\n");
    }).join("\n\n") + "\n";
}

function monDetails(mon) {
    const details = element("dl");
    const rows = [["Ability", mon.ability], ["Nature", mon.nature || "Random"], ["Gender", genderText(mon)],
                  ["Item", mon.item || "None"], ["IVs", stats(mon.ivs)]];
    if (mon.evs.some(value => value > 0)) rows.push(["EVs", stats(mon.evs)]);
    for (const [name, value] of rows) details.append(element("dt", "", name), element("dd", "", value));

    const moves = element("ul", "moves");
    for (const move of mon.moves) moves.append(element("li", "", move));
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
        if (variants.length > 1) {
            const sameSpecies = variants.every(variant => variant.species === variants[0].species);
            const choices = element("p", "variants", sameSpecies ? "Variant: " : "Random: ");
            for (const [index, variant] of variants.entries()) {
                const label = sameSpecies ? `${index + 1}: ${variant.ability}` : variant.species;
                const button = element("button", "", label);
                button.type = "button";
                button.setAttribute("aria-pressed", variant === mon);
                button.addEventListener("click", () => show(variant));
                choices.append(button);
            }
            card.append(choices);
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
    container.append(choices, layout);
    show(0);
    return container;
}

function rulesHint(team) {
    if (!team || !team.rules || !team.rules.length) return null;
    const label = team.rules.length === 1 ? "Battle rule: " : "Possible Battle rules: ";
    return element("p", "hint", label + team.rules.join(", "));
}

// Must match scenario_key() in export.py.
function scenarioKey(split) {
    // The Lilycove rival only matters for harder trainers.
    const lilycoveRival = harderTrainersBox.checked && lilycoveRivalBox.checked;
    const key = [levelCapsBox.checked, harderTrainersBox.checked, bossUpgradeBox.checked, lilycoveRival]
        .map(Number).join("");
    return levelCapsBox.checked ? `${key}-${split}` : key;
}

function trainerSection(trainer, location, levelCaps, battles = [trainer], selectedPlaces = null) {
    const section = element("section", "trainer");
    const header = element("div", "trainer-header");
    const places = selectedPlaces || trainer.places.filter(p => p.location === location);
    header.append(image(trainer.pic, "portrait", ""));
    for (const place of places) {
        if (place.sprite) header.append(image(place.sprite, "overworld", "Overworld sprite"));
    }

    const split = capSelect.value === "" ? null : Number(capSelect.value);

    const info = element("div");
    const title = element("h2", "", `${trainer.class} ${trainer.name}`);
    if (trainer.double) title.append(element("span", "badge", "Double battle"));
    const maps = new Set(places.map(p => mapName(p.map)));
    const cap = !levelCapsBox.checked ? "Level caps off" :
        split === null ? "Level cap not set" : `Level cap ${levelCaps[split]}`;
    info.append(title, element("p", "map", `${[...maps].join(", ")} · ${cap}`));
    header.append(info);
    section.append(header);

    if (trainer.gabbyBattle) {
        const choices = element("p", "variants", "Battle: ");
        for (const battle of battles) {
            const button = element("button", "", String(battle.gabbyBattle));
            button.type = "button";
            button.setAttribute("aria-pressed", battle === trainer);
            button.addEventListener("click", () =>
                section.replaceWith(trainerSection(battle, location, levelCaps, battles)));
            choices.append(button);
        }
        section.append(choices);
    }

    if (levelCapsBox.checked && split === null) {
        section.append(element("p", "warning", "Choose your current level cap to see this team."));
        return section;
    }

    const selectedTeam = trainer.teams[trainer.scenarios[scenarioKey(split)]];
    const rules = rulesHint(selectedTeam);
    if (rules) section.append(rules);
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
    for (const [index, trainer] of trainers.entries()) {
        header.append(image(trainer.pic, "portrait", ""));
        const place = trainer.places.find(p => p.script === link.scripts[index] && p.map === link.map);
        if (place.sprite) header.append(image(place.sprite, "overworld", "Overworld sprite"));
    }
    const info = element("div");
    const title = element("h2", "", trainers.map(t => `${t.class} ${t.name}`).join(" & "));
    title.append(element("span", "badge", "Two-trainer battle"));
    const split = capSelect.value === "" ? null : Number(capSelect.value);
    const cap = !levelCapsBox.checked ? "Level caps off" :
        split === null ? "Level cap not set" : `Level cap ${levelCaps[split]}`;
    info.append(title, element("p", "map", `${mapName(link.map)} · ${cap}`));
    if (partner) info.append(element("p", "", `Your ally: ${partner.name}`));
    header.append(info);
    section.append(header);

    let mode = battleSelect.value === "single" && link.optional ? "single" : "double";
    const content = element("div");
    const choices = element("p", "variants", "Battle: ");
    const buttons = [];

    const show = () => {
        buttons.forEach(([button, value]) => button.setAttribute("aria-pressed", value === mode));
        content.replaceChildren();
        if (levelCapsBox.checked && split === null) {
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
        if (rules.length) {
            const label = rules.length === 1 ? "Battle rule: " : "Possible Battle rules: ";
            content.append(element("p", "hint", label + rules.join(", ")));
        }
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

function render(data) {
    capSelect.disabled = !levelCapsBox.checked;
    lilycoveRivalBox.disabled = !harderTrainersBox.checked;

    const location = locationSelect.value;
    if (!location) {
        trainerList.replaceChildren(element("p", "hint", "Choose a location to see its trainers."));
        return;
    }

    const byId = new Map(data.trainers.map(trainer => [trainer.id, trainer]));
    const links = data.linkedBattles.filter(link => link.location === location);
    const byScript = new Map(links.flatMap(link => link.scripts.map(script => [script, link])));
    const visited = new Set();
    const trainers = data.trainers.filter(t => !t.partner && t.places.some(p => p.location === location));
    const visible = trainers.filter(t => !t.rival || isPlayersRival(t.rival));
    const gabbyBattles = visible.filter(t => t.gabbyBattle && matchesFilters(t))
        .sort((a, b) => a.gabbyBattle - b.gabbyBattle);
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
            if (matchesName && matchesBattle) sections.push(linkedBattleSection(link, pair, partner, data.levelCaps));
        }
        const unlinked = places.filter(place => !byScript.has(place.script));
        if (unlinked.length && matchesFilters(trainer) && (!trainer.gabbyBattle || trainer === gabbyBattles[0])) {
            sections.push(trainerSection(trainer, location, data.levelCaps,
                trainer.gabbyBattle ? gabbyBattles : [trainer], unlinked));
        }
    }
    if (trainers.some(t => t.rival && matchesFilters(t)) && !(genderSelect.value && starterSelect.value)) {
        sections.unshift(element("p", "warning",
            "You can meet your rival here. Choose your character and starter to see the team."));
    }
    if (!sections.length) sections.push(element("p", "hint", "No trainers here match these filters."));
    trainerList.replaceChildren(...sections);
}

// Selects the player's location whenever it changes, so a manual choice stays until the player moves on.
function followGame(data) {
    let lastSection = null;
    let timer;
    let session = 0;

    async function poll(current) {
        let status;
        try {
            const response = await fetch(LIVE_URL, { cache: "no-store", signal: AbortSignal.timeout(3000) });
            const game = await response.json();
            if (current !== session) return;
            if (!game.game) {
                status = game.reason === "unsupported"
                    ? "This ROM does not support live mode. Use a newer release."
                    : "Connected, waiting for your save to load.";
            } else {
                const section = data.maps[`${game.mapGroup}.${game.mapNum}`];
                const known = data.locations.some(location => location.id === section);
                status = known ? "Connected." : "Connected. No trainers in your current area.";
                if (game.version !== data.gameVersion) {
                    status += ` Your game is version ${game.version}, this guide is for ${data.gameVersion}.`;
                }
                if (section !== lastSection) {
                    lastSection = section;
                    locationSelect.value = known ? section : "";
                    render(data);
                }
            }
        } catch {
            if (current !== session) return;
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
        liveStatus.textContent = followBox.checked ? "Connecting…" : "";
        if (followBox.checked) poll(session);
    }

    followBox.checked = localStorage.getItem(followBox.id) === "true";
    followBox.addEventListener("change", () => {
        localStorage.setItem(followBox.id, followBox.checked);
        toggle();
    });
    toggle();
}

// The order matches the level caps in the data.
function capLabel(cap, index, count) {
    if (index === 0) return `Lv. ${cap} (before the first rival)`;
    if (index === count - 1) return `Lv. ${cap} (Champion)`;
    return `Lv. ${cap} (${index - 1} ${index === 2 ? "badge" : "badges"})`;
}

async function start() {
    const response = await fetch("data/trainers.json", { cache: "no-cache" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();

    document.getElementById("scenario").textContent = `Version ${data.gameVersion}`;
    for (const location of data.locations.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))) {
        locationSelect.add(new Option(location.name, location.id));
    }
    locationSelect.disabled = false;
    data.levelCaps.forEach((cap, index) =>
        capSelect.add(new Option(capLabel(cap, index, data.levelCaps.length), index)));

    // These describe the playthrough, so remember them.
    for (const input of [genderSelect, starterSelect, capSelect, levelCapsBox, harderTrainersBox, bossUpgradeBox,
                         lilycoveRivalBox]) {
        const property = input.type === "checkbox" ? "checked" : "value";
        const saved = localStorage.getItem(input.id);
        if (saved !== null) input[property] = property === "checked" ? saved === "true" : saved;
        input.addEventListener("change", () => {
            localStorage.setItem(input.id, input[property]);
            render(data);
        });
    }
    for (const input of [locationSelect, battleSelect]) {
        input.addEventListener("change", () => render(data));
    }
    searchInput.addEventListener("input", () => render(data));
    render(data);
    followGame(data);
}

start().catch(error => {
    trainerList.replaceChildren(element("p", "warning", `Could not load the trainer data (${error.message}).`));
});
