#!/usr/bin/env python3
"""Creates web/data/trainers.json by running the trainer export ROM in headless mGBA.

Run through `make -j16 trainer-guide`.
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import zlib
from pathlib import Path

TOOL_DIR = Path(__file__).resolve().parent
ROOT = TOOL_DIR.parent.parent
WEB_DATA = TOOL_DIR / "web" / "data"
OUTPUT = WEB_DATA / "trainers.json"
IMAGE_DIR = WEB_DATA / "images"
CACHE = WEB_DATA / "export-cache.json"
BATCH_SIZE = 24
EXPORT_WORKERS = 4
RULE_NAMES = {
    1: "Banned Type",
    2: "Banned Move Type",
    3: "No Healing",
    4: "No Critical Hits",
    5: "No Recoil",
    6: "No STAB",
    7: "Only STAB",
    8: "No Super Effective Moves",
    9: "1 HP",
    10: "1 PP",
    11: "Different Gender",
    12: "No Switching",
    13: "Perish Count",
    14: "No Repeating Moves",
    15: "No Priority",
    16: "No Held Items",
    17: "No Abilities",
    18: "No Status Conditions",
    19: "No Setup",
    20: "Trick Room",
    21: "No Physical Moves",
    22: "No Special Moves",
    23: "No Status Moves",
    24: "Inverse Battle",
    25: "First Move Only",
    26: "Truant",
    27: "No Misses",
}


def read(path):
    return (ROOT / path).read_text(encoding="utf-8")


def constants(path, prefix):
    matches = re.findall(rf"^#define\s+({prefix}\w+)\s+(\d+)\s*$", read(path), re.M)
    return {name: int(number) for name, number in matches}


def type_names():
    numbers = constants("include/constants/pokemon.h", "TYPE_")
    matches = re.findall(r'^\s*\[(TYPE_\w+)\]\s*=\s*\{\s*\.name\s*=\s*_\("([^"\n]*)"\)',
                         read("src/data/types_info.h"), re.M)
    names = {numbers[name]: value for name, value in matches if name in numbers}
    if set(names) != set(numbers.values()):
        raise ValueError("Could not resolve every Pokémon type name")
    return names


def section_names():
    sections = json.loads(read("src/data/region_map/region_map_sections.json"))["map_sections"]
    names = {s["id"]: s["name"].title() for s in sections if "name" in s}
    names["MAPSEC_DYNAMIC"] = "S.S. Tidal"
    return names


def map_names():
    """Name of every map, keyed by "group.number" as the running game counts them."""
    groups = json.loads(read("data/maps/map_groups.json"))
    return {f"{group}.{number}": name
            for group, key in enumerate(groups["group_order"])
            for number, name in enumerate(groups[key])}


def map_sections():
    """Location of every map, keyed like map_names()."""
    return {key: json.loads(read(f"data/maps/{name}/map.json"))["region_map_section"]
            for key, name in map_names().items()}


def map_objects(map_names):
    objects = {}
    for map_name in map_names:
        map_data = json.loads(read(f"data/maps/{map_name}/map.json"))
        for local_id, event in enumerate(map_data.get("object_events", []), start=1):
            place = {"map": map_name, "localId": local_id, "x": event["x"], "y": event["y"],
                     "script": event.get("script"),
                     "graphics": event.get("graphics_id"), "location": map_data["region_map_section"]}
            objects.setdefault(event.get("script"), []).append(place)
    return objects


def scan_map(map_name, objects):
    """Returns (section id, {trainer constant: [places]}) for the non-rematch battles of a map."""
    map_data = json.loads(read(f"data/maps/{map_name}/map.json"))
    trainers = {}
    scripts = {}
    battles = {}
    label = None
    path = ROOT / f"data/maps/{map_name}/scripts.inc"
    if not path.exists():
        return map_data["region_map_section"], trainers
    for line in path.read_text(encoding="utf-8").splitlines():
        label_match = re.match(r"(\w+)::?", line)
        if label_match:
            label = label_match.group(1)
            scripts[label] = []
            continue
        if label:
            scripts[label].append(line.split("@", 1)[0].strip())
        battle = re.match(r"\s*(trainerbattle\w*)\s+(.+)", line)
        if not battle or "rematch" in battle.group(1):
            continue
        args = [arg.strip() for arg in battle.group(2).split(",")]
        if battle.group(1) == "trainerbattle":
            # Trainer Hill generates opponents dynamically, rather than using this placeholder.
            if args[0] == "TRAINER_BATTLE_HILL":
                continue
            trainer_id = args[2]
        else:
            trainer_id = args[0]
        if not re.fullmatch(r"TRAINER_\w+", trainer_id):
            raise ValueError(f"Unrecognized trainer battle in {path}: {line}")
        battles.setdefault(label, []).append(trainer_id)
        places = trainers.setdefault(trainer_id, [])
        # Battles started by story scripts have no map object of their own.
        fallback = {"map": map_name, "localId": None, "x": None, "y": None, "script": None, "graphics": None,
                    "location": map_data["region_map_section"]}
        for place in objects.get(label, [fallback]):
            if place not in places:
                places.append(place.copy())

    for places in trainers.values():
        with_object = [p for p in places if p["localId"] is not None]
        if with_object:
            places[:] = with_object

    for event in map_data.get("coord_events", []):
        if event.get("type") != "trigger":
            continue
        pending = [event["script"]]
        seen = set()
        while pending:
            script = pending.pop()
            if script in seen:
                continue
            seen.add(script)
            for line in scripts.get(script, []):
                if re.match(r"trainerbattle\w*\s", line):
                    for trainer_id in battles.get(script, []):
                        for place in trainers[trainer_id]:
                            if place["map"] != map_name:
                                continue
                            trigger = {"x": event["x"], "y": event["y"]}
                            triggers = place.setdefault("triggers", [])
                            if trigger not in triggers:
                                triggers.append(trigger)
                    break
                branch = re.match(r"(goto\w*|call\w*|case)\s+(.+)", line)
                if branch:
                    target = branch.group(2).split(",")[-1].strip()
                    if target in scripts:
                        pending.append(target)
                    if branch.group(1) == "goto":
                        break
                if line in ("end", "return"):
                    break
    return map_data["region_map_section"], trainers


def configured_maps(config):
    entries = config["maps"]
    if config.get("includeAllMaps"):
        groups = json.loads(read("data/maps/map_groups.json"))
        entries = [name for group in groups["group_order"] for name in groups[group]]
    return [entry for entry in entries if not any(
        re.search(pattern, entry if isinstance(entry, str) else entry["map"])
        for pattern in config.get("excludeMaps", []))]


def collect_trainers(config):
    """Returns the trainers of the configured maps in guide order."""
    trainers = {}
    entries = configured_maps(config)
    map_names = [entry if isinstance(entry, str) else entry["map"] for entry in entries]
    objects = map_objects(map_names)
    shared = read("data/scripts/gabby_and_ty.inc")
    gabby_ids = {}
    for battle in range(1, 7):
        ids = []
        for person in ("Gabby", "Ty"):
            match = re.search(rf"^GabbyAndTy_EventScript_{person}Battle{battle}::\s*\n"
                              r"\s*trainerbattle_double\s+(TRAINER_\w+)", shared, re.M)
            if not match:
                raise ValueError(f"Missing Gabby & Ty battle {battle} script for {person}")
            ids.append(match.group(1))
        if ids[0] != ids[1]:
            raise ValueError(f"Gabby & Ty battle {battle} scripts use different trainers")
        gabby_ids[battle] = ids[0]
    if len(set(gabby_ids.values())) != len(gabby_ids):
        raise ValueError("Gabby & Ty battles must use distinct trainer IDs")
    for entry in entries:
        if isinstance(entry, str):
            entry = {"map": entry}
        _, found = scan_map(entry["map"], objects)
        # These battles are declared in a shared script rather than the map scripts.
        for battle in range(1, 7):
            places = [place for person in ("Gabby", "Ty")
                      for place in objects.get(f"GabbyAndTy_EventScript_{person}Battle{battle}", [])
                      if place["map"] == entry["map"]]
            if places:
                found[gabby_ids[battle]] = places
        ordered = sorted(found.items(), key=lambda item: item[1][0]["localId"] or sys.maxsize)
        for constant, places in ordered:
            if constant in config.get("excludeTrainers", []) or not re.match(entry.get("onlyTrainers", ""), constant):
                continue
            trainer = trainers.setdefault(constant, {"id": constant, "places": []})
            rival = re.match(r"TRAINER_(MAY|BRENDAN)_\w+_(TREECKO|TORCHIC|MUDKIP)$", constant)
            if rival:
                trainer["rival"] = {"name": rival.group(1), "starter": rival.group(2)}
            battle = next((battle for battle, trainer_id in gabby_ids.items() if trainer_id == constant), None)
            if battle is not None:
                trainer["gabbyBattle"] = battle
            for place in places:
                if place not in trainer["places"]:
                    trainer["places"].append(place.copy())
    return trainers


def collect_linked_battles(config, trainers):
    """Resolve reviewed object scripts to distinct trainer IDs and locations."""
    entries = configured_maps(config)
    included_maps = {entry if isinstance(entry, str) else entry["map"] for entry in entries}
    filtered_maps = {entry["map"]: entry["onlyTrainers"] for entry in entries
                     if isinstance(entry, dict) and "onlyTrainers" in entry}
    groups = json.loads(read("data/maps/map_groups.json"))
    all_objects = map_objects([name for group in groups["group_order"] for name in groups[group]])
    unfiltered_config = {**config, "excludeTrainers": [],
                         "maps": [entry if isinstance(entry, str) else entry["map"] for entry in config["maps"]]}
    unfiltered = collect_trainers(unfiltered_config)
    all_trainers_by_script = {}
    for trainer in unfiltered.values():
        for place in trainer["places"]:
            if place["script"]:
                all_trainers_by_script.setdefault(place["script"], []).append(trainer["id"])
    by_script = {}
    for trainer in trainers.values():
        for place in trainer["places"]:
            if place["script"]:
                by_script.setdefault(place["script"], []).append((trainer["id"], place))

    links = []
    seen = set()
    for key in ("linkedDoubles", "optionalDoubles"):
        for scripts in config[key]:
            if len(scripts) != 2 or any(script in seen for script in scripts):
                raise ValueError(f"Invalid or duplicate linked scripts: {scripts}")
            seen.update(scripts)
            objects = [all_objects.get(script, []) for script in scripts]
            if (any(len(places) != 1 for places in objects)
                    or objects[0][0]["map"] != objects[1][0]["map"]):
                raise ValueError(f"Linked scripts must have one object each on the same map: {scripts}")
            if objects[0][0]["map"] not in included_maps:
                continue
            missing = [script for script in scripts if not by_script.get(script)]
            if missing:
                pattern = filtered_maps.get(objects[0][0]["map"], "")
                for script in missing:
                    candidates = all_trainers_by_script.get(script, [])
                    if (len(candidates) != 1
                            or (candidates[0] not in config.get("excludeTrainers", [])
                                and re.match(pattern, candidates[0]))):
                        raise ValueError(f"Cannot resolve linked trainer for {script}")
                continue
            resolved = []
            for script in scripts:
                matches = by_script.get(script, [])
                if len(matches) != 1:
                    raise ValueError(f"Expected one trainer object for {script}, found {len(matches)}")
                resolved.append(matches[0])
            (first, first_place), (second, second_place) = resolved
            if first == second or first_place["map"] != second_place["map"]:
                raise ValueError(f"Linked trainers must be distinct and on the same map: {scripts}")
            for trainer_id in (first, second):
                if "pairedPrimary" in trainers[trainer_id]:
                    raise ValueError(f"{trainer_id} belongs to more than one linked battle")
                trainers[trainer_id]["pairedPrimary"] = first
            links.append({"scripts": scripts, "trainers": [first, second], "map": first_place["map"],
                          "location": first_place["location"], "optional": key == "optionalDoubles"})

    special = config["multiBattle"]
    if special["map"] not in included_maps:
        return links
    path = f"data/maps/{special['map']}/scripts.inc"
    match = re.search(rf"^{re.escape(special['script'])}::\s*\n\s*multi_2_vs_2\s+"
                      r"(TRAINER_\w+)\s*,[^,]+,\s*(TRAINER_\w+)\s*,[^,]+,\s*(PARTNER_\w+)",
                      read(path), re.M)
    if not match:
        raise ValueError(f"Cannot resolve multi battle {special['script']} in {path}")
    first, second, partner = match.groups()
    pattern = filtered_maps.get(special["map"])
    if (any(trainer_id in config.get("excludeTrainers", []) for trainer_id in (first, second, partner))
            or (pattern is not None and not all(re.match(pattern, trainer_id) for trainer_id in (first, second)))):
        return links
    scripts = special["opponentScripts"] + [special["partnerScript"]]
    objects = map_objects([special["map"]])
    for trainer_id, script in zip((first, second, partner), scripts):
        places = objects.get(script, [])
        if len(places) != 1 or trainer_id in trainers:
            raise ValueError(f"Expected one new multi-battle participant for {script} ({trainer_id})")
        trainers[trainer_id] = {"id": trainer_id, "places": [places[0].copy()], "pairedPrimary": first,
                                "multi": True, "partner": trainer_id == partner}
    links.append({"scripts": scripts[:2], "trainers": [first, second], "partner": partner,
                  "map": special["map"], "location": objects[scripts[0]][0]["location"], "optional": False})
    return links


def resolve_graphics(config, trainers):
    """Replaces the graphics constant of every place with its number and returns all used numbers."""
    numbers = constants("include/constants/event_objects.h", "OBJ_EVENT_GFX_")
    used = set()
    for trainer_id, trainer in trainers.items():
        override = next((graphics for pattern, graphics in config["overworld"].items()
                         if re.match(pattern, trainer_id)), None)
        if override is not None and override not in numbers:
            raise ValueError(f"Unknown overworld graphics {override} for {trainer_id}")
        for place in trainer["places"]:
            number = numbers.get(override or place["graphics"])
            place["graphics"] = number
            if number is not None:
                used.add(number)
    return sorted(used)


def scenario_key(level_caps, harder_trainers, boss_upgrade, lilycove_rival, split):
    """Must match scenarioKey() in web/app.js."""
    key = f"{level_caps:d}{harder_trainers:d}{boss_upgrade:d}{lilycove_rival:d}"
    return f"{key}-{split}" if level_caps else key


def showdown_names():
    """Showdown needs the region of regional forms, which the in-game species name does not contain."""
    suffixes = {"ALOLA": "-Alola", "GALAR": "-Galar", "HISUI": "-Hisui", "PALDEA": "-Paldea"}
    names = {}
    for constant, number in constants("include/constants/species.h", "SPECIES_").items():
        region = re.search(r"_(ALOLA|GALAR|HISUI|PALDEA)", constant)
        if region:
            names[number] = suffixes[region.group(1)]
    return names


def merge_genders(variants):
    """Merges rolls which only differ in gender and lists their possible genders."""
    merged = {}
    for mon in sorted(variants, key=lambda mon: (mon["species"], mon["gender"] == "F")):
        mon.pop("gender")
        mask = mon.pop("genderMask")
        if mask not in (1, 2, 3, 4):
            raise ValueError(f"Invalid gender mask {mask} for {mon['species']}")
        key = json.dumps({name: value for name, value in mon.items() if name != "pic"}, sort_keys=True)
        entry = merged.setdefault(key, {**mon, "genders": []})
        for bit, possible in ((1, "M"), (2, "F")):
            if mask & bit and possible not in entry["genders"]:
                entry["genders"].append(possible)
    return list(merged.values())


def write_png(path, width, height, palette, pixels):
    """Writes GBA 4bpp tile data as a PNG with palette color 0 transparent."""
    colors = []
    for index, (color,) in enumerate(struct.iter_unpack("<H", palette)):
        channels = [((color >> shift) & 31) * 255 // 31 for shift in (0, 5, 10)]
        colors.append(bytes(channels + [0 if index == 0 else 255]))

    rows = bytearray()
    for y in range(height):
        rows.append(0)  # PNG filter type
        for x in range(width):
            tile = (y // 8) * (width // 8) + x // 8
            byte = pixels[tile * 32 + (y % 8) * 4 + (x % 8) // 2]
            rows += colors[(byte >> (4 * (x % 2))) & 0xF]

    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    header = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    path.write_bytes(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header)
                     + chunk(b"IDAT", zlib.compress(bytes(rows))) + chunk(b"IEND", b""))


def load_charmap():
    charmap = {}
    for line in read("charmap.txt").splitlines():
        match = re.match(r"'(\\?.)'\s*=\s*([0-9A-F]{2})\s*(@.*)?$", line)
        if match:
            charmap.setdefault(int(match.group(2), 16), match.group(1)[-1])
    charmap.update({0x53: "Pk", 0x54: "Mn"})
    return charmap


def run_rom(elf, rom_test, arrays):
    """Patches the arrays into a copy of the ROM, runs it and returns the printed records."""
    with tempfile.TemporaryDirectory(prefix="trainer-guide-") as directory:
        patched = Path(directory) / elf.name
        shutil.copy(elf, patched)
        for symbol, packed in arrays.items():
            subprocess.run([ROOT / "tools/patchelf/patchelf", patched, symbol,
                            "".join(f"\\x{byte:02x}" for byte in packed)], check=True)
        result = subprocess.run([rom_test, "-l8", "-ClogLevel.gba.dma=0", "-S", "3", "-R", "r0", patched],
                                capture_output=True, text=True, timeout=600, check=True)
    return [json.loads(line) for line in re.findall(r"^GBA Debug: TG (\{.*\})$", result.stdout, re.M)]


def parse_records(records):
    """Turns the flat list of printed records into trainer entries, teams per scenario, level caps and images."""
    charmap = load_charmap()
    regions = showdown_names()
    def text(value):
        return "".join(charmap.get(byte, "?") for byte in bytes.fromhex(value))

    parsed = []
    scenarios = {}
    level_caps = {}
    images = {}
    teams = image = team = mon = None
    for record in records:
        kind = record.pop("type")
        if kind == "scenario":
            key = scenario_key(*(record[name] for name in
                                 ("levelCaps", "harderTrainers", "bossUpgrade", "lilycoveRival", "split")))
            teams = scenarios[key] = {}
            if record["levelCaps"]:
                level_caps[record["split"]] = record["levelCap"]
        elif kind == "team":
            team = teams[(record["id"], bool(record["paired"]))] = {
                "randomSpecies": bool(record["randomSpecies"]), "partner": bool(record["partner"]),
                "party": {}, "rules": []}
        elif kind == "ruleList":
            team["rules"] = []
        elif kind == "rule":
            team["rules"].append(RULE_NAMES.get(record["value"], f"Battle Rule {record['value']}"))
        elif kind == "image":
            image = images.setdefault(record.pop("key"), {**record, "palette": b"", "pixels": b""})
            image["palette"] = image["pixels"] = b""
        elif kind in ("palette", "pixels"):
            image[kind] += bytes.fromhex(record["data"])
        elif kind == "trainer":
            parsed.append({"number": record["id"], "name": text(record["name"]), "class": text(record["class"]),
                           "double": bool(record["double"]), "pic": f"data/images/front{record['pic']}.png",
                           "boss": bool(record["boss"]), "winstrate": bool(record["winstrate"])})
        elif kind == "mon":
            species = text(record["species"])
            mon = {"species": species, "level": record["level"], "pic": f"data/images/mon{record['pic']}.png",
                   "moves": [], "moveTypes": [], "abilities": []}
            if record["speciesId"] in regions:
                mon["showdownSpecies"] = species + regions[record["speciesId"]]
            team["party"].setdefault(record["slot"], []).append(mon)
        elif kind == "speciesTypes":
            mon["types"] = [text(value) for value in (record["first"], record["second"]) if value]
        elif kind == "gender":
            # MON_MALE, MON_FEMALE or MON_GENDERLESS
            mon["gender"] = {0x00: "M", 0xFE: "F", 0xFF: None}[record["gender"]]
            mon["genderMask"] = record["mask"]
        elif kind == "trait":
            random_nature = record.pop("randomNature")
            mon["abilityFixed"] = bool(record.pop("abilityFixed"))
            mon.update({key: text(value) for key, value in record.items()})
            if random_nature:
                mon["nature"] = None
        elif kind == "abilityOption":
            mon["abilities"].append(text(record["name"]))
        elif kind == "move":
            mon["moves"].append(text(record["name"]))
            mon["moveTypes"].append(text(record["moveType"]))
        elif kind == "stats":
            mon.update(record)
    return parsed, scenarios, [level_caps[split] for split in sorted(level_caps)], images


def game_version():
    header = read("include/config/general.h")
    return ".".join(re.search(rf"#define GAME_VERSION_{part}\s+(\d+)", header).group(1)
                    for part in ("MAJOR", "MINOR", "PATCH"))


def pack(values, size):
    return b"".join(value.to_bytes(size, "little") for value in values)


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def image_paths(trainer):
    yield trainer["pic"]
    for place in trainer["places"]:
        if place["sprite"]:
            yield place["sprite"]
    for teams in (trainer["teams"], trainer.get("pairedTeams", [])):
        for team in teams:
            for variants in team["party"]:
                for mon in variants:
                    yield mon["pic"]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("elf", type=Path)
    parser.add_argument("--rom-test", required=True)
    parser.add_argument("--fast", action="store_true", help="reuse valid trainer data where possible")
    args = parser.parse_args()

    config = json.loads((TOOL_DIR / "config.json").read_text(encoding="utf-8"))
    trainers = collect_trainers(config)
    links = collect_linked_battles(config, trainers)
    graphics = resolve_graphics(config, trainers)
    numbers = constants("include/constants/opponents.h", "TRAINER_")
    partner_base = int(re.search(r"^#define MAX_TRAINERS_COUNT\s+(\d+)",
                                 read("include/constants/opponents.h"), re.M).group(1))
    numbers.update({name: partner_base + number for name, number in
                    constants("include/constants/battle_partner.h", "PARTNER_").items()})
    IMAGE_DIR.mkdir(parents=True, exist_ok=True)
    level_caps = None
    fingerprint = {
        "rom": digest(args.elf.with_suffix(".gba")),
        "elf": digest(args.elf),
        "romTest": digest(Path(shutil.which(args.rom_test) or args.rom_test)),
        "patchElf": digest(ROOT / "tools/patchelf/patchelf"),
        "exporter": digest(Path(__file__)),
        "charmap": digest(ROOT / "charmap.txt"),
        "species": digest(ROOT / "include/constants/species.h"),
        "objects": digest(ROOT / "include/constants/event_objects.h"),
        "opponents": digest(ROOT / "include/constants/opponents.h"),
        "sections": digest(ROOT / "src/data/region_map/region_map_sections.json"),
        "version": digest(ROOT / "include/config/general.h"),
    }
    party_paths = (
        "src/battle_main.c",
        "src/battle_setup.c",
        "src/battle_tower.c",
        "src/pokemon.c",
        "src/caps.c",
        "src/difficulty.c",
        "src/trainer_see.c",
        "src/trainer_export.c",
        "src/data/moves_info.h",
        "src/data/types_info.h",
        "src/data/pokemon/species_info.h",
        "src/data/trainers.party",
        "src/data/battle_partners.party",
        "include/data.h",
        "include/trainer_export.h",
        "include/constants/species.h",
        "include/constants/opponents.h",
        "include/constants/battle_partner.h",
        "charmap.txt",
        "src/data/region_map/region_map_sections.json",
        "include/config/general.h",
    )
    metadata_paths = (
        "tools/trainer_guide/export.py",
        "tools/trainer_guide/config.json",
        "src/trainer_export.c",
        "src/battle_rules.c",
        "include/battle_rules.h",
        "include/constants/battle_rules.h",
        "include/constants/pokemon.h",
        "data/maps/map_groups.json",
    )
    party_fingerprint = {path: digest(ROOT / path) for path in party_paths}
    for path in sorted((ROOT / "src/data/pokemon/species_info").glob("*_families.h")):
        party_fingerprint[str(path.relative_to(ROOT))] = digest(path)
    party_fingerprint["romTest"] = fingerprint["romTest"]
    party_fingerprint["patchElf"] = fingerprint["patchElf"]
    metadata_fingerprint = {path: digest(ROOT / path) for path in metadata_paths}
    cached = {}
    party_changed = True
    metadata_changed = True
    if args.fast and CACHE.exists() and OUTPUT.exists():
        try:
            cache = json.loads(CACHE.read_text(encoding="utf-8"))
            if cache["output"] == digest(OUTPUT):
                cache_party = cache.get("partyFingerprint")
                cache_metadata = cache.get("metadataFingerprint")
                if cache_party == party_fingerprint:
                    data = json.loads(OUTPUT.read_text(encoding="utf-8"))
                    cached = {trainer["id"]: trainer for trainer in data["trainers"]}
                    level_caps = data["levelCaps"]
                    party_changed = False
                    metadata_changed = cache_metadata != metadata_fingerprint
                    if metadata_changed:
                        print("Fast export: rule/export metadata changed; refreshing special trainers.")
                else:
                    print("Fast export: party dependencies changed; rebuilding the export.")
            else:
                print("Fast export: cached output changed; rebuilding the export.")
        except (KeyError, TypeError, ValueError, OSError) as error:
            print(f"Fast export: invalid cache ({error}); rebuilding the export.")
            cached = {}
            level_caps = None
    elif args.fast:
        print("Fast export: no complete cache; rebuilding the export.")

    entries = []
    for trainer in trainers.values():
        contexts = {place["map"] == "PetalburgCity_Gym" for place in trainer["places"]}
        if len(contexts) != 1:
            raise ValueError(f"{trainer['id']} needs separate Petalburg Gym and other-map scenarios")
        mandatory = any(re.match(pattern, trainer["id"]) for pattern in config["mandatory"])
        optional = any(re.match(pattern, trainer["id"]) for pattern in config.get("optional", []))
        if mandatory and optional:
            raise ValueError(f"{trainer['id']} matches both mandatory and optional patterns")
        trainer["mandatory"] = True if mandatory else False if optional else None
        previous = cached.get(trainer["id"])
        old_contexts = {place["map"] == "PetalburgCity_Gym" for place in previous["places"]} if previous else set()
        refresh_special = (metadata_changed
                           and (True in contexts
                                or bool(previous and previous.get("boss"))
                                or bool(trainer.get("partner"))))
        if (previous and contexts == old_contexts
                and previous.get("pairedPrimary") == trainer.get("pairedPrimary")
                and previous.get("multi") == trainer.get("multi")
                and not refresh_special):
            keys = ("name", "class", "double", "pic", "boss", "winstrate", "teams", "scenarios")
            trainer.update({key: previous[key] for key in keys})
            if trainer.get("pairedPrimary"):
                trainer.update({key: previous[key] for key in ("pairedTeams", "pairedScenarios")})
        else:
            entries.append(trainer)

    if cached:
        print(f"Fast export: reusing {len(trainers) - len(entries)} trainers; exporting {len(entries)}.")

    def export_batch(start):
        batch = entries[start:start + BATCH_SIZE]
        ids = [numbers[trainer["id"]] for trainer in batch]
        gym = []
        for trainer in batch:
            contexts = {place["map"] == "PetalburgCity_Gym" for place in trainer["places"]}
            if len(contexts) != 1:
                raise ValueError(f"{trainer['id']} needs separate Petalburg Gym and other-map scenarios")
            gym.append(int(contexts.pop()))
        print(f"Exporting trainers {start + 1}-{start + len(batch)} of {len(entries)}", flush=True)
        records = run_rom(args.elf.resolve(), args.rom_test, {
            "gTrainerExportIds": pack(ids + [0], 2),
            "gTrainerExportPetalburgGym": pack(gym, 1),
            "gTrainerExportPrimary": pack([numbers[t["pairedPrimary"]] if "pairedPrimary" in t else 0
                                           for t in batch], 2),
            "gTrainerExportMulti": pack([int(t.get("multi", False)) for t in batch], 1),
            "gTrainerExportGfxIds": pack((graphics if start == 0 and not args.fast else []) + [0xFFFF], 2),
            "gTrainerExportSkipImages": pack([int(args.fast)], 1),
        })
        return ids, parse_records(records)

    starts = list(range(0, len(entries), BATCH_SIZE))
    with ThreadPoolExecutor(max_workers=EXPORT_WORKERS) as executor:
        for offset in range(0, len(starts), EXPORT_WORKERS):
            batch_starts = starts[offset:offset + EXPORT_WORKERS]
            for start, (ids, (parsed, scenarios, batch_caps, images)) in zip(
                    batch_starts, executor.map(export_batch, batch_starts)):
                batch = entries[start:start + BATCH_SIZE]
                # Six option sets have a team per cap; six more have level caps off.
                expected = 6 * len(batch_caps) + 6
                expected_teams = {(number, paired) for trainer, number in zip(batch, ids)
                                  for paired in ((True,) if trainer.get("partner") else
                                                 (False, True) if trainer.get("pairedPrimary") else (False,))}
                if ([entry["number"] for entry in parsed] != ids or len(scenarios) != expected
                        or any(set(teams) != expected_teams for teams in scenarios.values())
                        or (level_caps is not None and batch_caps != level_caps)):
                    sys.exit(f"Export incomplete: got {len(parsed)} of {len(ids)} trainers and {len(scenarios)} scenarios")
                level_caps = batch_caps
                for key, image in images.items():
                    write_png(IMAGE_DIR / f"{key}.png", image["width"], image["height"], image["palette"], image["pixels"])

                for trainer, entry in zip(batch, parsed):
                    number = entry.pop("number")
                    trainer.update(entry)
                    if "rival" in trainer:
                        trainer["class"] = "RIVAL"
                    for paired in ((True,) if trainer.get("partner") else
                                   (False, True) if trainer.get("pairedPrimary") else (False,)):
                        # Many scenarios result in the same team, so each team is only stored once.
                        unique = {}
                        indexes = {}
                        for key, teams in scenarios.items():
                            source = teams[(number, paired)]
                            party = source["party"]
                            if source["randomSpecies"]:
                                by_species = {}
                                variants = merge_genders([dict(mon) for slot in sorted(party) for mon in party[slot]])
                                for mon in variants:
                                    by_species.setdefault(mon.get("showdownSpecies", mon["species"]), []).append(mon)
                                slots = list(by_species.values())
                            else:
                                slots = [merge_genders([dict(mon) for mon in party[slot]]) for slot in sorted(party)]
                            team = {"randomSpecies": source["randomSpecies"], "party": slots,
                                    "rules": source.get("rules", [])}
                            indexes[key] = unique.setdefault(json.dumps(team, sort_keys=True), len(unique))
                        prefix = "paired" if paired else ""
                        trainer[prefix + ("Scenarios" if paired else "scenarios")] = indexes
                        trainer[prefix + ("Teams" if paired else "teams")] = [json.loads(team) for team in unique]
                    if trainer.get("partner"):
                        trainer["teams"] = trainer["pairedTeams"]
                        trainer["scenarios"] = trainer["pairedScenarios"]
    for link in links:
        if "partner" not in link:
            first, second = (trainers[trainer_id] for trainer_id in link["trainers"])
            if (first["boss"], first["winstrate"]) != (second["boss"], second["winstrate"]):
                raise ValueError(f"Trainer order can change the teams for {link['scripts']}")
    for trainer in trainers.values():
        # The index of the trainer's "defeated" flag
        trainer["number"] = numbers[trainer["id"]]
        for place in trainer["places"]:
            number = place.pop("graphics")
            place["sprite"] = None if number is None else f"data/images/overworld{number}.png"

    if not args.fast:
        missing = {path for trainer in trainers.values() for path in image_paths(trainer)
                   if not (TOOL_DIR / "web" / path).is_file()}
        if missing:
            sys.exit(f"Export incomplete: {len(missing)} referenced images are missing")

    names = section_names()
    sections = dict.fromkeys(place["location"] for t in trainers.values() for place in t["places"])
    data = {
        "gameVersion": game_version(),
        "levelCaps": level_caps,
        "ruleNames": RULE_NAMES,
        "typeNames": type_names(),
        "locations": [{"id": section, "name": names[section]} for section in sections],
        "maps": map_sections(),
        "mapNames": map_names(),
        "trainers": list(trainers.values()),
        "linkedBattles": links,
    }
    OUTPUT.write_text(json.dumps(data, separators=(",", ":"), ensure_ascii=False) + "\n", encoding="utf-8")
    CACHE.write_text(json.dumps({"fingerprint": fingerprint,
                                 "partyFingerprint": party_fingerprint,
                                 "metadataFingerprint": metadata_fingerprint,
                                 "output": digest(OUTPUT)}, indent=2) + "\n",
                     encoding="utf-8")
    print(f"Wrote {len(trainers)} trainers to {OUTPUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
