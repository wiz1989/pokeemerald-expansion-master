#include "global.h"

#ifdef TRAINER_EXPORT

// Only built by `make trainer-guide`. Prints trainer parties as JSON lines in headless mGBA.
#include "battle.h"
#include "battle_main.h"
#include "battle_setup.h"
#include "battle_tower.h"
#include "battle_util.h"
#include "battle_rules.h"
#include "caps.h"
#include "data.h"
#include "decompress.h"
#include "difficulty.h"
#include "event_data.h"
#include "event_object_movement.h"
#include "item.h"
#include "load_save.h"
#include "malloc.h"
#include "move.h"
#include "palette.h"
#include "pokemon.h"
#include "random.h"
#include "sprite.h"
#include "trainer_export.h"
#include "trainer_guide.h"
#include "constants/abilities.h"
#include "constants/characters.h"
#include "constants/battle_partner.h"
#include "constants/battle_rules.h"
#include "constants/flags.h"
#include "constants/maps.h"
#include "constants/moves.h"
#include "constants/opponents.h"
#include "constants/pokemon.h"
#include "constants/trainers.h"

#define EXPORT_PRINT(...) MgbaPrintf(MGBA_LOG_INFO, __VA_ARGS__)
#define NAME_LENGTH 32
#define BYTES_PER_LINE 64
#define EXPORT_ROLLS 32  // RNG seeds tried per trainer to find split evolutions
#define MAX_VARIANTS 8

// Patched into the ROM by tools/trainer_guide/export.py.
// Trainers to export, ending with TRAINER_NONE.
const volatile u16 gTrainerExportIds[1024] = {TRAINER_NONE};
// Whether each corresponding trainer is encountered in Petalburg Gym.
const volatile u8 gTrainerExportPetalburgGym[1024] = {0};
// Primary opponent for a two-trainer battle, or TRAINER_NONE for single-only entries.
const volatile u16 gTrainerExportPrimary[1024] = {TRAINER_NONE};
const volatile u8 gTrainerExportMulti[1024] = {0};
// Overworld graphics to export, ending with 0xFFFF.
const volatile u16 gTrainerExportGfxIds[256] = {0xFFFF};
const volatile u8 gTrainerExportSkipImages = FALSE;

// Every variant of every scenario refers to a picture, but each one only has to be printed once.
static EWRAM_DATA u8 sPrintedMonPics[NUM_SPECIES * 4 / 8 + 1] = {0};
static EWRAM_DATA u8 sGenderMasks[PARTY_SIZE] = {0};
static EWRAM_DATA u8 sPartyNatures[PARTY_SIZE] = {0};
static EWRAM_DATA u16 sPartyAbilities[PARTY_SIZE][3] = {0};
static EWRAM_DATA u8 sPartyAbilityCounts[PARTY_SIZE] = {0};
static EWRAM_DATA bool8 sPartyAbilityFixed[PARTY_SIZE] = {0};

// Same order as the level cap list in caps.c
// Names are printed as hex so that the export script can decode every character with charmap.txt.
static const char *Hex(const u8 *name)
{
    static const char sDigits[] = "0123456789ABCDEF";
    static char sBuffers[5][NAME_LENGTH * 2 + 1]; // one per name used in a single print
    static u32 sNext = 0;
    char *buffer = sBuffers[sNext];
    u32 i;

    sNext = (sNext + 1) % ARRAY_COUNT(sBuffers);
    for (i = 0; i < NAME_LENGTH && name[i] != EOS; i++)
    {
        buffer[i * 2] = sDigits[name[i] >> 4];
        buffer[i * 2 + 1] = sDigits[name[i] & 0xF];
    }
    buffer[i * 2] = '\0';
    return buffer;
}

static void __attribute__((noreturn)) ExitEmulator(u8 exitCode)
{
    register u32 r0 asm("r0") = exitCode;
    asm volatile("swi 0x3" :: "r" (r0));
    while (1);
}

static void PrintBytes(const char *type, const void *data, u32 size)
{
    static const char sDigits[] = "0123456789ABCDEF";
    char buffer[BYTES_PER_LINE * 2 + 1];
    const u8 *bytes = data;
    u32 i, j, length;

    for (i = 0; i < size; i += BYTES_PER_LINE)
    {
        length = min(size - i, BYTES_PER_LINE);
        for (j = 0; j < length; j++)
        {
            buffer[j * 2] = sDigits[bytes[i + j] >> 4];
            buffer[j * 2 + 1] = sDigits[bytes[i + j] & 0xF];
        }
        buffer[length * 2] = '\0';
        EXPORT_PRINT("TG {\"type\":\"%s\",\"data\":\"%s\"}", type, buffer);
    }
}

static void PrintImage(const char *key, u32 id, u32 width, u32 height, const void *pixels, const u16 *palette)
{
    EXPORT_PRINT("TG {\"type\":\"image\",\"key\":\"%s%d\",\"width\":%d,\"height\":%d}", key, id, width, height);
    PrintBytes("palette", palette, PLTT_SIZE_4BPP);
    PrintBytes("pixels", pixels, width * height / 2);
}

static void ExportTrainerPic(u32 pic)
{
    u8 *pixels;

    if (gTrainerExportSkipImages)
        return;
    pixels = Alloc(TRAINER_PIC_SIZE * MAX_TRAINER_PIC_FRAMES);

    DecompressDataWithHeaderWram(gTrainerSprites[pic].frontPic.data, pixels);
    PrintImage("front", pic, 64, 64, pixels, gTrainerSprites[pic].palette.data);
    Free(pixels);
}

// Exports the front sprite of this species, gender and shininess and returns its image number.
static u32 ExportMonPic(struct Pokemon *mon)
{
    u32 species = GetMonData(mon, MON_DATA_SPECIES);
    u32 personality = GetMonData(mon, MON_DATA_PERSONALITY);
    bool32 shiny = IsMonShiny(mon);
    u32 number = species * 4 + (GetMonGender(mon) == MON_FEMALE) * 2 + shiny;
    u8 *pixels;

    if (gTrainerExportSkipImages || (sPrintedMonPics[number / 8] & (1 << (number % 8))))
        return number;
    sPrintedMonPics[number / 8] |= 1 << (number % 8);

    pixels = Alloc(MON_PIC_SIZE * MAX_MON_PIC_FRAMES);
    LoadSpecialPokePic(pixels, species, personality, TRUE);
    PrintImage("mon", number, MON_PIC_WIDTH, MON_PIC_HEIGHT, pixels,
               GetMonSpritePalFromSpeciesAndPersonality(species, shiny, personality));
    Free(pixels);
    return number;
}

// Exports the first frame (facing down) of an overworld sprite.
static void ExportObjectGraphics(u16 graphicsId)
{
    const struct ObjectEventGraphicsInfo *info = GetObjectEventGraphicsInfo(graphicsId);
    const void *pixels = info->images[0].data;
    u8 *buffer = NULL;
    u32 slot;

    if (info->compressed)
    {
        buffer = Alloc(GetDecompressedDataSize(pixels));
        DecompressDataWithHeaderWram(pixels, buffer);
        pixels = buffer;
    }
    FreeAllSpritePalettes();
    slot = LoadObjectEventPalette(info->paletteTag);
    PrintImage("overworld", graphicsId, info->width, info->height, pixels, &gPlttBufferUnfaded[OBJ_PLTT_ID(slot)]);
    TRY_FREE_AND_SET_NULL(buffer);
}

static u8 GenderMask(u8 gender)
{
    if (gender == MON_MALE)
        return 1;
    if (gender == MON_FEMALE)
        return 2;
    return 4;
}

void TrainerExport_RecordGenders(u32 slot, const struct TrainerMon *entry, u16 species, u32 personality, bool32 randomGender)
{
    u32 candidate;
    u8 mask = 0;
    u32 i, nature;
    const u8 genders[] = {MON_MALE, MON_FEMALE};

    sPartyNatures[slot] = entry->nature;
    for (i = 0; i < (randomGender ? ARRAY_COUNT(genders) : 1); i++)
    {
        for (nature = 0; nature < NUM_NATURES; nature++)
        {
            if (entry->nature != NATURE_RANDOM && nature != entry->nature)
                continue;
            candidate = randomGender
                ? (personality & 0xFFFFFF00) | GeneratePersonalityForGender(genders[i], entry->species)
                : personality;
            ModifyPersonalityForNature(&candidate, nature);
            mask |= GenderMask(GetGenderFromSpeciesAndPersonality(species, candidate));
        }
    }
    sGenderMasks[slot] = mask;
}

void TrainerExport_RecordAbilities(u32 slot, const struct TrainerMon *entry, u16 species, bool32 partner)
{
    const struct SpeciesInfo *original = &gSpeciesInfo[entry->species];
    u32 i, j, count = 0;
    bool32 fixed = entry->ability != ABILITY_NONE;

    if (partner && fixed)
    {
        for (i = 0; i < ARRAY_COUNT(original->abilities); i++)
            if (original->abilities[i] == entry->ability)
                break;
        if (i == ARRAY_COUNT(original->abilities))
            fixed = FALSE;
    }

    sPartyAbilityFixed[slot] = fixed;
    if (!fixed)
    {
        u32 limit = partner ? NUM_NORMAL_ABILITY_SLOTS : (B_TRAINER_MON_RANDOM_ABILITY ? 3 : 1);
        // Opponents choose a slot using the original species, then resolve it on the evolved species.
        for (i = 0; i < limit; i++)
        {
            u16 ability;
            if (i != 0 && original->abilities[i] == ABILITY_NONE)
                continue;
            ability = GetAbilityBySpecies(species, i);
            for (j = 0; j < count && sPartyAbilities[slot][j] != ability; j++)
                ;
            if (j == count)
                sPartyAbilities[slot][count++] = ability;
        }
    }
    sPartyAbilityCounts[slot] = count;
}

static void PrintMon(u32 slot, u32 partySlot, struct Pokemon *mon)
{
    u32 i;
    u32 species = GetMonData(mon, MON_DATA_SPECIES);
    u32 type1 = GetSpeciesType(species, 0);
    u32 type2 = GetSpeciesType(species, 1);
    u32 item = GetMonData(mon, MON_DATA_HELD_ITEM);
    u32 pic = ExportMonPic(mon);

    EXPORT_PRINT("TG {\"type\":\"mon\",\"slot\":%d,\"speciesId\":%d,\"species\":\"%s\",\"level\":%d,\"pic\":%d}",
                 slot, species,
                 Hex(GetSpeciesName(species)),
                 GetMonData(mon, MON_DATA_LEVEL),
                 pic);
    EXPORT_PRINT("TG {\"type\":\"speciesTypes\",\"first\":\"%s\",\"second\":\"%s\"}",
                 Hex(gTypesInfo[type1].name), type1 != type2 ? Hex(gTypesInfo[type2].name) : "");
    EXPORT_PRINT("TG {\"type\":\"gender\",\"gender\":%d,\"mask\":%d}", GetMonGender(mon), sGenderMasks[partySlot]);
    EXPORT_PRINT("TG {\"type\":\"trait\",\"ability\":\"%s\",\"abilityFixed\":%d,\"nature\":\"%s\",\"randomNature\":%d,\"item\":\"%s\"}",
                 sPartyAbilityFixed[partySlot] ? Hex(gAbilitiesInfo[GetMonAbility(mon)].name) : "",
                 sPartyAbilityFixed[partySlot],
                 Hex(gNaturesInfo[GetNature(mon)].name),
                 sPartyNatures[partySlot] == NATURE_RANDOM,
                 item != ITEM_NONE ? Hex(GetItemName(item)) : "");

    for (i = 0; i < sPartyAbilityCounts[partySlot]; i++)
        EXPORT_PRINT("TG {\"type\":\"abilityOption\",\"name\":\"%s\"}",
                     Hex(gAbilitiesInfo[sPartyAbilities[partySlot][i]].name));

    for (i = 0; i < MAX_MON_MOVES; i++)
    {
        u32 move = GetMonData(mon, MON_DATA_MOVE1 + i);
        if (move != MOVE_NONE)
        {
            u32 type = move == MOVE_HIDDEN_POWER
                ? GetDynamicMoveType(mon, move, 0, MON_OUTSIDE_BATTLE)
                : GetMoveType(move);
            EXPORT_PRINT("TG {\"type\":\"move\",\"name\":\"%s\",\"moveType\":\"%s\"}",
                         Hex(GetMoveName(move)), Hex(gTypesInfo[type].name));
        }
    }

    // Order: HP, Atk, Def, SpA, SpD, Speed
    EXPORT_PRINT("TG {\"type\":\"stats\",\"ivs\":[%d,%d,%d,%d,%d,%d],\"evs\":[%d,%d,%d,%d,%d,%d]}",
                 GetMonData(mon, MON_DATA_HP_IV), GetMonData(mon, MON_DATA_ATK_IV),
                 GetMonData(mon, MON_DATA_DEF_IV), GetMonData(mon, MON_DATA_SPATK_IV),
                 GetMonData(mon, MON_DATA_SPDEF_IV), GetMonData(mon, MON_DATA_SPEED_IV),
                 GetMonData(mon, MON_DATA_HP_EV), GetMonData(mon, MON_DATA_ATK_EV),
                 GetMonData(mon, MON_DATA_DEF_EV), GetMonData(mon, MON_DATA_SPATK_EV),
                 GetMonData(mon, MON_DATA_SPDEF_EV), GetMonData(mon, MON_DATA_SPEED_EV));
}

// Hash of everything that can differ between two rolls of the same party slot
static u32 VariantHash(struct Pokemon *mon, u32 partySlot)
{
    u32 i, hash = GetMonData(mon, MON_DATA_SPECIES);

    hash = hash * 31 + sPartyAbilityFixed[partySlot];
    if (sPartyAbilityFixed[partySlot])
        hash = hash * 31 + GetMonAbility(mon);
    else
        for (i = 0; i < sPartyAbilityCounts[partySlot]; i++)
            hash = hash * 31 + sPartyAbilities[partySlot][i];
    hash = hash * 31 + GetMonGender(mon);
    hash = hash * 31 + sPartyNatures[partySlot];
    hash = hash * 31 + GetMonData(mon, MON_DATA_HELD_ITEM);
    for (i = 0; i < MAX_MON_MOVES; i++)
        hash = hash * 31 + GetMonData(mon, MON_DATA_MOVE1 + i);
    return hash;
}

static void SetLevelCapFlags(u32 count)
{
    u32 i;

    for (i = 0; i < TRAINER_GUIDE_SPLITS; i++)
    {
        if (i < count)
            FlagSet(gTrainerGuideLevelCapFlags[i]);
        else
            FlagClear(gTrainerGuideLevelCapFlags[i]);
    }
}

// Prints what does not depend on the game options.
static void ExportTrainerInfo(u16 trainerId)
{
    u32 pic = GetTrainerPicFromId(trainerId);

    EXPORT_PRINT("TG {\"type\":\"trainer\",\"id\":%d,\"name\":\"%s\",\"class\":\"%s\",\"double\":%d,\"pic\":%d,\"boss\":%d,\"winstrate\":%d}",
                 trainerId,
                 Hex(GetTrainerNameFromId(trainerId)),
                 Hex(gTrainerClasses[GetTrainerClassFromId(trainerId)].name),
                 GetTrainerBattleType(trainerId) == TRAINER_BATTLE_TYPE_DOUBLES,
                 pic, IsBossTrainer(trainerId), GetTrainerClassFromId(trainerId) == TRAINER_CLASS_WINSTRATE);
    ExportTrainerPic(pic);
}

static void ExportSpecialRules(u16 trainerId, bool32 paired)
{
    u32 i;

    if (IsBossTrainer(trainerId))
    {
        if (IsE4Trainer(trainerId) && gSaveBlock2Ptr->bossUpgrade)
        {
            const u8 eliteFourRules[] =
            {
                BATTLERULE_NOSTAB,
                BATTLERULE_NOSUPEREFFECTIVE,
                BATTLERULE_BANNEDMOVECAT_PHYSICAL,
                BATTLERULE_BANNEDMOVECAT_SPECIAL,
            };
            u32 count = ARRAY_COUNT(eliteFourRules);
            EXPORT_PRINT("TG {\"type\":\"ruleList\",\"id\":%d,\"paired\":%d,\"count\":%d",
                         trainerId, paired, count);
            for (i = 0; i < count; i++)
                EXPORT_PRINT("TG {\"type\":\"rule\",\"value\":%d}", eliteFourRules[i]);
        }
        else if (IsChampion(trainerId) && gSaveBlock2Ptr->bossUpgrade)
        {
            EXPORT_PRINT("TG {\"type\":\"ruleList\",\"id\":%d,\"paired\":%d,\"count\":%d",
                         trainerId, paired, 1);
            EXPORT_PRINT("TG {\"type\":\"rule\",\"value\":%d}", BATTLERULE_NOSTAB);
        }
        else if (HasLimitedRulesPool(trainerId) && gSaveBlock2Ptr->bossUpgrade)
        {
            for (i = 0; i < GetBossPoolsCount(); i++)
            {
                if (gBossRulePools[i].trainerId == trainerId)
                {
                    EXPORT_PRINT("TG {\"type\":\"ruleList\",\"id\":%d,\"paired\":%d,\"count\":%d",
                                 trainerId, paired, BOSS_RULE_POOL_SIZE);
                    for (u32 rule = 0; rule < BOSS_RULE_POOL_SIZE; rule++)
                        EXPORT_PRINT("TG {\"type\":\"rule\",\"value\":%d}", gBossRulePools[i].rules[rule]);
                    break;
                }
            }
        }
        else
        {
            u32 count = 0;
            for (i = 1; i < GetBattleRuleCount(); i++)
            {
                if (IsBossRule(i))
                    count++;
            }
            EXPORT_PRINT("TG {\"type\":\"ruleList\",\"id\":%d,\"paired\":%d,\"count\":%d",
                         trainerId, paired, count);
            for (i = 1; i < GetBattleRuleCount(); i++)
            {
                if (IsBossRule(i))
                    EXPORT_PRINT("TG {\"type\":\"rule\",\"value\":%d}", i);
            }
        }
        return;
    }

    u8 petalburgRule = BATTLERULE_NONE;
    switch (trainerId)
    {
    case TRAINER_MARY:
        petalburgRule = BATTLERULE_BANNEDMOVECAT_SPECIAL;
        break;
    case TRAINER_RANDALL:
        petalburgRule = BATTLERULE_NOSAMESEX;
        break;
    case TRAINER_ALEXIA:
        petalburgRule = BATTLERULE_NOMISSES;
        break;
    case TRAINER_PARKER:
        petalburgRule = BATTLERULE_NOSWITCHING;
        break;
    case TRAINER_GEORGE:
        petalburgRule = BATTLERULE_PERISHCOUNT;
        break;
    case TRAINER_BERKE:
        petalburgRule = BATTLERULE_INVERSE;
        break;
    case TRAINER_JODY:
        petalburgRule = BATTLERULE_BANNEDMOVECAT_STATUS;
        break;
    }
    if (petalburgRule != BATTLERULE_NONE)
    {
        EXPORT_PRINT("TG {\"type\":\"ruleList\",\"id\":%d,\"paired\":%d,\"count\":%d",
                     trainerId, paired, 1);
        EXPORT_PRINT("TG {\"type\":\"rule\",\"value\":%d}", petalburgRule);
    }
}

static void ExportGruntEvolution(u16 trainerId, u16 baseSpecies, u16 species, u8 level, u32 *slot, u32 depth)
{
    const struct Evolution *evolutions = GetSpeciesEvolutions(species);
    bool32 hasEvolution = FALSE;
    u32 i;

    if (depth > 32)
        ExitEmulator(1);
    if (evolutions != NULL)
    {
        for (i = 0; evolutions[i].method != EVOLUTIONS_END; i++)
        {
            if (TrainerExport_IsEvolutionAllowed(&evolutions[i], level, FlagGet(FLAG_MET_RIVAL_LILYCOVE)))
            {
                hasEvolution = TRUE;
                ExportGruntEvolution(trainerId, baseSpecies, evolutions[i].targetSpecies, level, slot, depth + 1);
            }
        }
    }
    if (!hasEvolution)
    {
        TrainerExport_CreateGruntParty(gEnemyParty, trainerId, baseSpecies, species);
        PrintMon((*slot)++, 0, &gEnemyParty[0]);
    }
}

static void ExportGruntPool(u16 trainerId)
{
    const u16 *species;
    u32 i, slot = 0;
    u32 count = TrainerExport_GetGruntPool(trainerId, &species);
    u8 level;

    if (count == 0)
        ExitEmulator(1);
    SeedRng(0);
    TrainerExport_CreateGruntParty(gEnemyParty, trainerId, species[0], species[0]);
    level = GetMonData(&gEnemyParty[0], MON_DATA_LEVEL);
    for (i = 0; i < count; i++)
        ExportGruntEvolution(trainerId, species[i], species[i], level, &slot, 0);
}

static void ExportTeam(u16 trainerId, u16 primary, bool32 paired, bool32 multi)
{
    u32 i, j, seed, rolls, partySize, trainerClass, hash;
    u32 seen[PARTY_SIZE][MAX_VARIANTS];
    u32 seenCount[PARTY_SIZE] = {0};
    bool32 partner = IsPartnerTrainerId(trainerId);
    bool32 isDouble = paired || GetTrainerBattleType(trainerId) == TRAINER_BATTLE_TYPE_DOUBLES;
    bool32 randomSpecies;

    gBattleTypeFlags = BATTLE_TYPE_TRAINER | (isDouble ? BATTLE_TYPE_DOUBLE : 0);
    if (paired)
        gBattleTypeFlags |= BATTLE_TYPE_TWO_OPPONENTS;
    if (multi)
        gBattleTypeFlags |= BATTLE_TYPE_MULTI | BATTLE_TYPE_INGAME_PARTNER;
    TRAINER_BATTLE_PARAM.opponentA = primary;
    trainerClass = GetTrainerClassFromId(trainerId);
    randomSpecies = gSaveBlock2Ptr->harderTrainers && (IsAquaGrunt(trainerClass) || IsMagmaGrunt(trainerClass));

    EXPORT_PRINT("TG {\"type\":\"team\",\"id\":%d,\"paired\":%d,\"partner\":%d,\"randomSpecies\":%d}",
                 trainerId, paired, partner, randomSpecies);
    ExportSpecialRules(trainerId, paired);

    if (randomSpecies)
    {
        ExportGruntPool(trainerId);
        return;
    }

    // Some choices like split evolutions are made with Random() in every battle.
    // Grunt pools are exported separately.
    rolls = EXPORT_ROLLS;
    for (seed = 0; seed < rolls; seed++)
    {
        SeedRng(seed);
        if (partner)
        {
            const struct Trainer *ally = &gBattlePartners[GetBattlePartnerDifficultyLevel(trainerId)]
                                                        [trainerId - TRAINER_PARTNER(PARTNER_NONE)];
            FillPartnerParty(trainerId);
            partySize = min(ally->partySize, PARTY_SIZE / 2);
        }
        else
        {
            partySize = TrainerExport_CreateParty(gEnemyParty, trainerId);
            if (paired)
                partySize = min(partySize, PARTY_SIZE / 2);
        }
        for (i = 0; i < partySize; i++)
        {
            struct Pokemon *mon = partner ? &gPlayerParty[PARTY_SIZE / 2 + i] : &gEnemyParty[i];
            hash = VariantHash(mon, i);
            for (j = 0; j < seenCount[i] && seen[i][j] != hash; j++)
                ;
            if (j == seenCount[i] && j < MAX_VARIANTS)
            {
                seen[i][seenCount[i]++] = hash;
                PrintMon(i, i, mon);
            }
        }
    }
}

static void ExportScenario(u32 split)
{
    u32 i;

    SetLevelCapFlags(split);

    EXPORT_PRINT("TG {\"type\":\"scenario\",\"levelCaps\":%d,\"harderTrainers\":%d,\"bossUpgrade\":%d,\"lilycoveRival\":%d,\"split\":%d,\"levelCap\":%d}",
                 gSaveBlock2Ptr->levelCaps, gSaveBlock2Ptr->harderTrainers, gSaveBlock2Ptr->bossUpgrade,
                 FlagGet(FLAG_MET_RIVAL_LILYCOVE), split, GetCurrentLevelCap());
    for (i = 0; i < ARRAY_COUNT(gTrainerExportIds) && gTrainerExportIds[i] != TRAINER_NONE; i++)
    {
        gSaveBlock1Ptr->location.mapGroup = gTrainerExportPetalburgGym[i] ? MAP_GROUP(MAP_PETALBURG_CITY_GYM) : -1;
        gSaveBlock1Ptr->location.mapNum = gTrainerExportPetalburgGym[i] ? MAP_NUM(MAP_PETALBURG_CITY_GYM) : -1;
        if (!IsPartnerTrainerId(gTrainerExportIds[i]))
            ExportTeam(gTrainerExportIds[i], gTrainerExportIds[i], FALSE, FALSE);
        if (gTrainerExportPrimary[i] != TRAINER_NONE)
            ExportTeam(gTrainerExportIds[i], gTrainerExportPrimary[i], TRUE, gTrainerExportMulti[i]);
    }
}

void TrainerExport_Run(void)
{
    u32 i, options, split, lastSplit;

    if (!MgbaOpen())
        return;

    // Save blocks are still empty this early in the boot, so all flags and options are off.
    SetSaveBlocksPointers(0);
    gBattleStruct = AllocZeroed(sizeof(*gBattleStruct));

    for (i = 0; i < ARRAY_COUNT(gTrainerExportGfxIds) && gTrainerExportGfxIds[i] != 0xFFFF; i++)
        ExportObjectGraphics(gTrainerExportGfxIds[i]);
    for (i = 0; i < ARRAY_COUNT(gTrainerExportIds) && gTrainerExportIds[i] != TRAINER_NONE; i++)
        ExportTrainerInfo(gTrainerExportIds[i]);

    // Every combination of the game options and of having defeated the rival in Lilycove City
    for (options = 0; options < 16; options++)
    {
        bool32 lilycoveRival = (options >> 3) & 1;

        gSaveBlock2Ptr->levelCaps = options & 1;
        gSaveBlock2Ptr->harderTrainers = (options >> 1) & 1;
        gSaveBlock2Ptr->bossUpgrade = (options >> 2) & 1;

        // The rival only unlocks evolutions and grunt species for harder trainers.
        if (lilycoveRival && !gSaveBlock2Ptr->harderTrainers)
            continue;
        if (lilycoveRival)
            FlagSet(FLAG_MET_RIVAL_LILYCOVE);
        else
            FlagClear(FLAG_MET_RIVAL_LILYCOVE);
        // Without level caps the player's progress does not change the levels.
        lastSplit = gSaveBlock2Ptr->levelCaps ? TRAINER_GUIDE_SPLITS : 0;
        for (split = 0; split <= lastSplit; split++)
            ExportScenario(split);
    }

    ExitEmulator(0);
}

#endif // TRAINER_EXPORT
