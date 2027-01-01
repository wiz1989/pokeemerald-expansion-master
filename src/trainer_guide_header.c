#include "global.h"
#include "battle_rules.h"
#include "event_data.h"
#include "trainer_guide.h"
#include "constants/opponents.h"

#define TRAINER_FLAG_BYTES (MAX_TRAINERS_COUNT / 8)

STATIC_ASSERT(TRAINER_FLAGS_START % 8 == 0 && MAX_TRAINERS_COUNT % 8 == 0, TrainerFlagsAreNotByteAligned);
STATIC_ASSERT(MAX_CONCURRENT_RULES == 3, TrainerGuideRuleCountChanged);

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
    sTrainerGuideState.opponentA = opponentA < MAX_TRAINERS_COUNT ? opponentA : TRAINER_NONE;
    sTrainerGuideState.opponentB = opponentB < MAX_TRAINERS_COUNT ? opponentB : TRAINER_NONE;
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
    /*0x0B*/ u8 revision; // 1 added the state, 2 active opponents, 3 active rules
    /*0x0C*/ struct SaveBlock1 **saveBlock1;
    /*0x10*/ const struct TrainerGuideState *state;
    /*0x14*/ const u8 *battleRules;
    /*0x18*/ const bool8 *battleRulesInitialized;
};

__attribute__((section(".text.header_rhh"))) USED static const struct TrainerGuideHeader sTrainerGuideHeader =
{
    .magic = "TGUIDE1",
    .versionMajor = GAME_VERSION_MAJOR,
    .versionMinor = GAME_VERSION_MINOR,
    .versionPatch = GAME_VERSION_PATCH,
    .revision = 3,
    .saveBlock1 = &gSaveBlock1Ptr,
    .state = &sTrainerGuideState,
    .battleRules = gActiveBattleRules,
    .battleRulesInitialized = &gBattleRulesInitialized,
};
