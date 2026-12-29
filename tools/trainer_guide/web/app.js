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
const requiredSelect = document.getElementById("required");
const battleSelect = document.getElementById("battle");
const searchInput = document.getElementById("search");
const trainerList = document.getElementById("trainers");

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

function gruntPool(slots) {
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
    layout.append(detail, element("p", "hint",
        "Grunt single battles will always randomize three party members out of the shown pool."));
    container.append(choices, layout);
    show(0);
    return container;
}

// Must match scenario_key() in export.py.
function scenarioKey(split) {
    // The Lilycove rival only matters for harder trainers.
    const lilycoveRival = harderTrainersBox.checked && lilycoveRivalBox.checked;
    const key = [levelCapsBox.checked, harderTrainersBox.checked, bossUpgradeBox.checked, lilycoveRival]
        .map(Number).join("");
    return levelCapsBox.checked ? `${key}-${split}` : key;
}

function trainerSection(trainer, location, levelCaps, battles = [trainer]) {
    const section = element("section", "trainer");
    const header = element("div", "trainer-header");
    const places = trainer.places.filter(p => p.location === location);
    header.append(image(trainer.pic, "portrait", ""));
    for (const place of places) {
        if (place.sprite) header.append(image(place.sprite, "overworld", "Overworld sprite"));
    }

    const split = capSelect.value === "" ? null : Number(capSelect.value);

    const info = element("div");
    const title = element("h2", "", `${trainer.class} ${trainer.name}`);
    const requirement = trainer.mandatory === null ? "Requirement unknown" : trainer.mandatory ? "Mandatory" : "Optional";
    title.append(element("span", "badge", requirement));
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

    const { party: slots, randomSpecies } = trainer.teams[trainer.scenarios[scenarioKey(split)]];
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

// The rival is the character the player did not pick.
function isPlayersRival(rival) {
    const name = { BOY: "MAY", GIRL: "BRENDAN" }[genderSelect.value];
    return rival.name === name && rival.starter === starterSelect.value;
}

function matchesFilters(trainer) {
    const requirement = trainer.mandatory === null ? "unknown" : trainer.mandatory ? "mandatory" : "optional";
    if (requiredSelect.value && requirement !== requiredSelect.value) return false;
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

    const trainers = data.trainers.filter(t => t.places.some(p => p.location === location) && matchesFilters(t));
    const visible = trainers.filter(t => !t.rival || isPlayersRival(t.rival));
    const gabbyBattles = visible.filter(t => t.gabbyBattle).sort((a, b) => a.gabbyBattle - b.gabbyBattle);
    const sections = visible.filter(t => !t.gabbyBattle || t === gabbyBattles[0])
        .map(t => trainerSection(t, location, data.levelCaps, t.gabbyBattle ? gabbyBattles : [t]));
    if (trainers.some(t => t.rival) && !(genderSelect.value && starterSelect.value)) {
        sections.unshift(element("p", "warning",
            "You can meet your rival here. Choose your character and starter to see the team."));
    }
    if (!sections.length) sections.push(element("p", "hint", "No trainers here match these filters."));
    trainerList.replaceChildren(...sections);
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
    for (const input of [locationSelect, requiredSelect, battleSelect]) {
        input.addEventListener("change", () => render(data));
    }
    searchInput.addEventListener("input", () => render(data));
    render(data);
}

start().catch(error => {
    trainerList.replaceChildren(element("p", "warning", `Could not load the trainer data (${error.message}).`));
});
