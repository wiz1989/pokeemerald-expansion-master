#include "global.h"
#include "battle.h"
#include "battle_rules.h"
#include "event_data.h"
#include "trainer_guide.h"
#include "constants/opponents.h"
#include "constants/battle_rules.h"

#define TRAINER_FLAG_BYTES (MAX_TRAINERS_COUNT / 8)
#define TRAINER_GUIDE_HIDDEN_RULE 0xFF

STATIC_ASSERT(TRAINER_FLAGS_START % 8 == 0 && MAX_TRAINERS_COUNT % 8 == 0, TrainerFlagsAreNotByteAligned);
STATIC_ASSERT(MAX_CONCURRENT_RULES == 3, TrainerGuideRuleCountChanged);
STATIC_ASSERT(BATTLERULE_NOMISSES < TRAINER_GUIDE_HIDDEN_RULE, TrainerGuideHiddenRuleConflicts);
STATIC_ASSERT(sizeof(struct SaveBlock1) <= 0xFFFF && sizeof(struct SaveBlock2) <= 0xFFFF
              && sizeof(struct SaveBlock3) <= 0xFFFF, TrainerGuideSaveOffsetsTooLarge);

const u16 gTrainerGuideLevelCapFlags[TRAINER_GUIDE_SPLITS] =
{
    FLAG_APPROACHED_FIRST_RIVAL,
    FLAG_BADGE01_GET,
    FLAG_BADGE02_GET,
    FLAG_BADGE03_GET,
    FLAG_BADGE04_GET,
    FLAG_BADGE05_GET,
    FLAG_BADGE06_GET,
    FLAG_BADGE07_GET,
    FLAG_BADGE08_GET,
    FLAG_IS_CHAMPION,
};

// The parts of the save which the guide needs, so the script does not depend on the save layout.
struct TrainerGuideState
{
    /*0x00*/ u8 ready;
    /*0x01*/ u8 gender;
    /*0x02*/ u8 starter; // 0xFF before the player has one
    /*0x03*/ u8 split;   // Index of the current level cap
    /*0x04*/ u8 levelCaps;
    /*0x05*/ u8 harderTrainers;
    /*0x06*/ u8 bossUpgrade;
    /*0x07*/ u8 lilycoveRival;
    /*0x08*/ u8 defeated[TRAINER_FLAG_BYTES];
    /*0x74*/ u16 opponentA;
    /*0x76*/ u16 opponentB;
};

static EWRAM_DATA struct TrainerGuideState sTrainerGuideState = {0};
static EWRAM_DATA u8 sVisibleBattleRules[MAX_CONCURRENT_RULES] = {0};
static EWRAM_DATA bool8 sVisibleBattleRulesReady = FALSE;

void TrainerGuide_Update(void)
{
    u32 split;

    for (split = 0; split < TRAINER_GUIDE_SPLITS; split++)
    {
        if (!FlagGet(gTrainerGuideLevelCapFlags[split]))
            break;
    }

    sTrainerGuideState.gender = gSaveBlock2Ptr->playerGender;
    sTrainerGuideState.starter = FlagGet(FLAG_SYS_POKEMON_GET) ? VarGet(VAR_STARTER_MON) : 0xFF;
    sTrainerGuideState.split = split;
    sTrainerGuideState.levelCaps = gSaveBlock2Ptr->levelCaps;
    sTrainerGuideState.harderTrainers = gSaveBlock2Ptr->harderTrainers;
    sTrainerGuideState.bossUpgrade = gSaveBlock2Ptr->bossUpgrade;
    sTrainerGuideState.lilycoveRival = FlagGet(FLAG_MET_RIVAL_LILYCOVE);
    memcpy(sTrainerGuideState.defeated, &gSaveBlock1Ptr->flags[TRAINER_FLAGS_START / 8], TRAINER_FLAG_BYTES);
    TrainerGuide_SetBattle(TRAINER_NONE, TRAINER_NONE);
    sTrainerGuideState.ready = TRUE;
}

void TrainerGuide_SetBattle(u16 opponentA, u16 opponentB)
{
    sVisibleBattleRulesReady = FALSE;
    sTrainerGuideState.opponentA = opponentA < MAX_TRAINERS_COUNT ? opponentA : TRAINER_NONE;
    sTrainerGuideState.opponentB = opponentB < MAX_TRAINERS_COUNT ? opponentB : TRAINER_NONE;
}

void TrainerGuide_UpdateBattleRules(void)
{
    u32 i;

    sVisibleBattleRulesReady = FALSE;
    if (sTrainerGuideState.opponentA == TRAINER_NONE || !gBattleRulesInitialized || gBattleStruct == NULL)
        return;

    for (i = 0; i < MAX_CONCURRENT_RULES; i++)
    {
        u8 rule = gActiveBattleRules[i];
        sVisibleBattleRules[i] = rule == BATTLERULE_NONE || IsBattleRuleRevealed(rule)
                              ? rule : TRAINER_GUIDE_HIDDEN_RULE;
    }
    sVisibleBattleRulesReady = TRUE;
}

// Lets the trainer guide's mGBA script find live data in any build.
// The script searches the start of the ROM for the magic, so keep the layout in
// sync with tools/trainer_guide/web/trainer_guide.lua.
struct TrainerGuideHeader
{
    /*0x00*/ char magic[8];
    /*0x08*/ u8 versionMajor;
    /*0x09*/ u8 versionMinor;
    /*0x0A*/ u8 versionPatch;
    /*0x0B*/ u8 revision; // 1 state, 2 opponents, 3 rules, 4 banned types, 5 reveal-safe rules
    /*0x0C*/ struct SaveBlock1 **saveBlock1;
    /*0x10*/ const struct TrainerGuideState *state;
    /*0x14*/ const u8 *battleRules;
    /*0x18*/ const bool8 *battleRulesInitialized;
    /*0x1C*/ struct SaveBlock2 **saveBlock2;
    /*0x20*/ struct SaveBlock3 **saveBlock3;
    /*0x24*/ u16 lastTrainerIdOffset;
    /*0x26*/ u16 flagsOffset;
    /*0x28*/ u16 speciesTypesOffset;
    /*0x2A*/ u16 moveTypesOffset;
    /*0x2C*/ u16 speciesDebugOffset;
    /*0x2E*/ u16 moveDebugOffset;
    /*0x30*/ u16 speciesDebugFlag;
    /*0x32*/ u16 moveDebugFlag;
    /*0x34*/ u16 trainerCount;
    /*0x36*/ u8 rerollEachBattle;
};

__attribute__((section(".text.header_rhh"))) USED static const struct TrainerGuideHeader sTrainerGuideHeader =
{
    .magic = "TGUIDE1",
    .versionMajor = GAME_VERSION_MAJOR,
    .versionMinor = GAME_VERSION_MINOR,
    .versionPatch = GAME_VERSION_PATCH,
    .revision = 5,
    .saveBlock1 = &gSaveBlock1Ptr,
    .state = &sTrainerGuideState,
    .battleRules = sVisibleBattleRules,
    .battleRulesInitialized = &sVisibleBattleRulesReady,
    .saveBlock2 = &gSaveBlock2Ptr,
    .saveBlock3 = &gSaveBlock3Ptr,
    .lastTrainerIdOffset = offsetof(struct SaveBlock1, lastTrainerId),
    .flagsOffset = offsetof(struct SaveBlock1, flags),
    .speciesTypesOffset = offsetof(struct SaveBlock2, randomSpeciesType),
    .moveTypesOffset = offsetof(struct SaveBlock3, randomMoveType),
    .speciesDebugOffset = offsetof(struct SaveBlock2, DebugRandomSpeciesType),
    .moveDebugOffset = offsetof(struct SaveBlock2, DebugRandomMoveType),
    .speciesDebugFlag = FLAG_DEBUG_RANDOMSPECIESTYPE,
    .moveDebugFlag = FLAG_DEBUG_RANDOMMOVETYPE,
    .trainerCount = TRAINERS_COUNT,
    .rerollEachBattle = REROLL_EACH_BATTLE,
};
