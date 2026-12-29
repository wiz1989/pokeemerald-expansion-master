#!/usr/bin/env python3
"""Creates web/data/trainers.json by running the trainer export ROM in headless mGBA.

Run through `make -j16 trainer-guide`.
"""
import argparse
import json
import re
import shutil
import struct
import subprocess
import sys
import zlib
from pathlib import Path

TOOL_DIR = Path(__file__).resolve().parent
ROOT = TOOL_DIR.parent.parent
WEB_DATA = TOOL_DIR / "web" / "data"
OUTPUT = WEB_DATA / "trainers.json"
IMAGE_DIR = WEB_DATA / "images"


def read(path):
    return (ROOT / path).read_text(encoding="utf-8")


def constants(path, prefix):
    matches = re.findall(rf"^#define\s+({prefix}\w+)\s+(\d+)\s*$", read(path), re.M)
    return {name: int(number) for name, number in matches}


def section_names():
    sections = json.loads(read("src/data/region_map/region_map_sections.json"))["map_sections"]
    return {s["id"]: s["name"].title() for s in sections if "name" in s}


def scan_map(map_name):
    """Returns (section id, {trainer constant: [places]}) for the non-rematch battles of a map."""
    map_data = json.loads(read(f"data/maps/{map_name}/map.json"))
    objects = {}
    for local_id, event in enumerate(map_data.get("object_events", []), start=1):
        objects.setdefault(event.get("script"), []).append(
            {"localId": local_id, "x": event["x"], "y": event["y"], "graphics": event.get("graphics_id")})

    trainers = {}
    label = None
    for line in read(f"data/maps/{map_name}/scripts.inc").splitlines():
        label_match = re.match(r"(\w+)::?", line)
        if label_match:
            label = label_match.group(1)
            continue
        battle = re.match(r"\s*(trainerbattle\w*)\s+(TRAINER_\w+)", line)
        if not battle or "rematch" in battle.group(1):
            continue
        places = trainers.setdefault(battle.group(2), [])
        # Battles started by story scripts have no map object of their own.
        for obj in objects.get(label, [{"localId": None, "x": None, "y": None, "graphics": None}]):
            place = {"map": map_name, **obj}
            if place not in places:
                places.append(place)

    for places in trainers.values():
        with_object = [p for p in places if p["localId"] is not None]
        if with_object:
            places[:] = with_object
    return map_data["region_map_section"], trainers


def collect_trainers(config):
    """Returns the trainers of the configured maps in guide order."""
    trainers = {}
    for entry in config["maps"]:
        if isinstance(entry, str):
            entry = {"map": entry}
        section, found = scan_map(entry["map"])
        ordered = sorted(found.items(), key=lambda item: item[1][0]["localId"] or sys.maxsize)
        for constant, places in ordered:
            if not re.match(entry.get("onlyTrainers", ""), constant):
                continue
            trainer = trainers.setdefault(constant, {"id": constant, "places": []})
            rival = re.match(r"TRAINER_(MAY|BRENDAN)_\w+_(TREECKO|TORCHIC|MUDKIP)$", constant)
            if rival:
                trainer["rival"] = {"name": rival.group(1), "starter": rival.group(2)}
            trainer["places"] += [{**place, "location": section} for place in places]
    return trainers


def resolve_graphics(config, trainers):
    """Replaces the graphics constant of every place with its number and returns all used numbers."""
    numbers = constants("include/constants/event_objects.h", "OBJ_EVENT_GFX_")
    used = set()
    for trainer_id, trainer in trainers.items():
        override = next((graphics for prefix, graphics in config["overworld"].items()
                         if trainer_id.startswith(prefix)), None)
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


def level_cap_split(config, constant):
    return next((split for pattern, split in config["splits"].items() if re.search(pattern, constant)),
                config["defaultSplit"])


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
    """Merges rolls which only differ in gender and lists the genders each variant can have."""
    merged = {}
    for mon in sorted(variants, key=lambda mon: (mon["species"], mon["gender"] == "F")):
        gender = mon.pop("gender")
        key = json.dumps({name: value for name, value in mon.items() if name != "pic"}, sort_keys=True)
        entry = merged.setdefault(key, {**mon, "genders": []})
        if gender and gender not in entry["genders"]:
            entry["genders"].append(gender)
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
    patched = elf.with_name(elf.stem + "-run.elf")
    shutil.copy(elf, patched)
    try:
        for symbol, packed in arrays.items():
            subprocess.run([ROOT / "tools/patchelf/patchelf", patched, symbol,
                            "".join(f"\\x{byte:02x}" for byte in packed)], check=True)
        result = subprocess.run([rom_test, "-l8", "-ClogLevel.gba.dma=0", "-S", "3", "-R", "r0", patched],
                                capture_output=True, text=True, timeout=600, check=True)
    finally:
        patched.unlink()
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
            team = teams[record["id"]] = {"randomSpecies": bool(record["randomSpecies"]), "party": {}}
        elif kind == "image":
            image = images.setdefault(record.pop("key"), {**record, "palette": b"", "pixels": b""})
            image["palette"] = image["pixels"] = b""
        elif kind in ("palette", "pixels"):
            image[kind] += bytes.fromhex(record["data"])
        elif kind == "trainer":
            parsed.append({"number": record["id"], "name": text(record["name"]), "class": text(record["class"]),
                           "double": bool(record["double"]), "pic": f"data/images/front{record['pic']}.png"})
        elif kind == "mon":
            species = text(record["species"])
            mon = {"species": species, "level": record["level"], "pic": f"data/images/mon{record['pic']}.png",
                   "moves": []}
            if record["speciesId"] in regions:
                mon["showdownSpecies"] = species + regions[record["speciesId"]]
            team["party"].setdefault(record["slot"], []).append(mon)
        elif kind == "gender":
            # MON_MALE, MON_FEMALE or MON_GENDERLESS
            mon["gender"] = {0x00: "M", 0xFE: "F", 0xFF: None}[record["gender"]]
        elif kind == "trait":
            mon.update({key: text(value) for key, value in record.items()})
            # Hardy is what the game uses for natures which trainers.party does not set.
            if mon["nature"] == "Hardy":
                mon["nature"] = None
        elif kind == "move":
            mon["moves"].append(text(record["name"]))
        elif kind == "stats":
            mon.update(record)
    return parsed, scenarios, [level_caps[split] for split in sorted(level_caps)], images


def game_version():
    header = read("include/config/general.h")
    return ".".join(re.search(rf"#define GAME_VERSION_{part}\s+(\d+)", header).group(1)
                    for part in ("MAJOR", "MINOR", "PATCH"))


def pack(values, size):
    return b"".join(value.to_bytes(size, "little") for value in values)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("elf", type=Path)
    parser.add_argument("--rom-test", required=True)
    args = parser.parse_args()

    config = json.loads((TOOL_DIR / "config.json").read_text(encoding="utf-8"))
    trainers = collect_trainers(config)
    graphics = resolve_graphics(config, trainers)
    numbers = constants("include/constants/opponents.h", "TRAINER_")
    ids = [numbers[constant] for constant in trainers]

    parsed, scenarios, level_caps, images = parse_records(run_rom(args.elf.resolve(), args.rom_test, {
        "gTrainerExportIds": pack(ids + [0], 2),
        "gTrainerExportGfxIds": pack(graphics + [0xFFFF], 2),
    }))
    # Six option sets have a team per level cap, the six without level caps have one.
    expected = 6 * len(level_caps) + 6
    if ([entry["number"] for entry in parsed] != ids or len(scenarios) != expected
            or any(list(teams) != ids for teams in scenarios.values())):
        sys.exit(f"Export incomplete: got {len(parsed)} of {len(ids)} trainers and {len(scenarios)} scenarios")

    IMAGE_DIR.mkdir(parents=True, exist_ok=True)
    for key, image in images.items():
        write_png(IMAGE_DIR / f"{key}.png", image["width"], image["height"], image["palette"], image["pixels"])

    for trainer, entry in zip(trainers.values(), parsed):
        number = entry.pop("number")
        trainer.update(entry)
        if "rival" in trainer:
            trainer["class"] = "RIVAL"
        trainer["mandatory"] = any(re.match(pattern, trainer["id"]) for pattern in config["mandatory"])
        trainer["split"] = level_cap_split(config, trainer["id"])
        # Many scenarios result in the same team, so each team is only stored once.
        unique = {}
        trainer["scenarios"] = {}
        for key, teams in scenarios.items():
            party = teams[number]["party"]
            team = {"randomSpecies": teams[number]["randomSpecies"],
                    "party": [merge_genders([dict(mon) for mon in party[slot]]) for slot in sorted(party)]}
            index = unique.setdefault(json.dumps(team, sort_keys=True), len(unique))
            trainer["scenarios"][key] = index
        trainer["teams"] = [json.loads(team) for team in unique]
        for place in trainer["places"]:
            number = place.pop("graphics")
            place["sprite"] = None if number is None else f"data/images/overworld{number}.png"

    names = section_names()
    sections = dict.fromkeys(place["location"] for t in trainers.values() for place in t["places"])
    data = {
        "gameVersion": game_version(),
        "levelCaps": level_caps,
        "locations": [{"id": section, "name": names[section]} for section in sections],
        "trainers": list(trainers.values()),
    }
    OUTPUT.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Wrote {len(trainers)} trainers to {OUTPUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
