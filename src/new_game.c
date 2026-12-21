#include "global.h"
#include "new_game.h"
#include "random.h"
#include "pokemon.h"
#include "roamer.h"
#include "pokemon_size_record.h"
#include "script.h"
#include "lottery_corner.h"
#include "play_time.h"
#include "mauville_old_man.h"
#include "match_call.h"
#include "lilycove_lady.h"
#include "load_save.h"
#include "pokeblock.h"
#include "dewford_trend.h"
#include "berry.h"
#include "rtc.h"
#include "easy_chat.h"
#include "event_data.h"
#include "money.h"
#include "trainer_hill.h"
#include "tv.h"
#include "coins.h"
#include "text.h"
#include "overworld.h"
#include "mail.h"
#include "battle_records.h"
#include "item.h"
#include "pokedex.h"
#include "apprentice.h"
#include "frontier_util.h"
#include "pokedex.h"
#include "save.h"
#include "link_rfu.h"
#include "main.h"
#include "contest.h"
#include "item_menu.h"
#include "pokemon_storage_system.h"
#include "pokemon_jump.h"
#include "decoration_inventory.h"
#include "secret_base.h"
#include "player_pc.h"
#include "field_specials.h"
#include "berry_powder.h"
#include "mystery_gift.h"
#include "union_room_chat.h"
#include "constants/map_groups.h"
#include "constants/items.h"
#include "difficulty.h"
#include "follower_npc.h"

extern const u8 EventScript_ResetAllMapFlags[];

static void ClearFrontierRecord(void);
static void WarpToTruck(void);
static void ResetMiniGamesRecords(void);
static void ResetItemFlags(void);
static void ResetDexNav(void);

EWRAM_DATA bool8 gDifferentSaveFile = FALSE;
EWRAM_DATA bool8 gEnableContestDebugging = FALSE;
static u8 sNewGameMode = NEW_GAME_MODE_MYSTERY;

static const struct ContestWinner sContestWinnerPicDummy =
{
    .monName = _(""),
    .trainerName = _("")
};

void SetTrainerId(u32 trainerId, u8 *dst)
{
    dst[0] = trainerId;
    dst[1] = trainerId >> 8;
    dst[2] = trainerId >> 16;
    dst[3] = trainerId >> 24;
}

u32 GetTrainerId(u8 *trainerId)
{
    return (trainerId[3] << 24) | (trainerId[2] << 16) | (trainerId[1] << 8) | (trainerId[0]);
}

void CopyTrainerId(u8 *dst, u8 *src)
{
    s32 i;
    for (i = 0; i < TRAINER_ID_LENGTH; i++)
        dst[i] = src[i];
}

static void InitPlayerTrainerId(void)
{
    u32 trainerId = (Random() << 16) | GetGeneratedTrainerIdLower();
    SetTrainerId(trainerId, gSaveBlock2Ptr->playerTrainerId);
}

// L=A isnt set here for some reason.
// MYSTERY MODE
static void SetDefaultOptions(void)
{
    // vanilla
    gSaveBlock2Ptr->optionsTextSpeed = OPTIONS_TEXT_SPEED_FAST;
    gSaveBlock2Ptr->optionsWindowFrameType = 0;
    gSaveBlock2Ptr->optionsSound = OPTIONS_SOUND_MONO;
    gSaveBlock2Ptr->optionsBattleStyle = OPTIONS_BATTLE_STYLE_SET;
    gSaveBlock2Ptr->optionsBattleSceneOff = FALSE;
    gSaveBlock2Ptr->regionMapZoom = FALSE;

    // hack
    gSaveBlock2Ptr->battleSpeed = OPTIONS_BATTLE_SCENE_1X;
    gSaveBlock2Ptr->halfDamage = TRUE;
    gSaveBlock2Ptr->revealRule = TRUE;
    gSaveBlock2Ptr->announceRules = ANNOUNCE_RULES_NEVER;
    gSaveBlock2Ptr->concurrentRules = OPTIONS_CONCURRENT_RULES_1;
    gSaveBlock2Ptr->instaRuleTrigger = FALSE;
    gSaveBlock2Ptr->activateNoCritRule = FALSE;
    gSaveBlock2Ptr->harderTrainers = TRUE;
    gSaveBlock2Ptr->bossUpgrade = FALSE;
    gSaveBlock2Ptr->dayNightTint = FALSE;
    gSaveBlock2Ptr->rulesInfo = FALSE;

    // nuzlocke
    gSaveBlock2Ptr->permadeath = TRUE;
    gSaveBlock2Ptr->noBagInBattle = TRUE;
    gSaveBlock2Ptr->dupeClause = TRUE;
    gSaveBlock2Ptr->metLocClause = TRUE;
    gSaveBlock2Ptr->levelCaps = TRUE;

    memset(gSaveBlock3Ptr->metLocations, 0, 32);
    gSaveBlock3Ptr->metLocsInitialized = 1;
}

// MASTERY MODE
static void SetDefaultOptions_FlygonHG(void)
{
    // vanilla
    gSaveBlock2Ptr->optionsTextSpeed = OPTIONS_TEXT_SPEED_FAST;
    gSaveBlock2Ptr->optionsWindowFrameType = 0;
    gSaveBlock2Ptr->optionsSound = OPTIONS_SOUND_MONO;
    gSaveBlock2Ptr->optionsBattleStyle = OPTIONS_BATTLE_STYLE_SET;
    gSaveBlock2Ptr->optionsBattleSceneOff = FALSE;
    gSaveBlock2Ptr->regionMapZoom = FALSE;

    // hack
    gSaveBlock2Ptr->battleSpeed = OPTIONS_BATTLE_SCENE_1X;
    gSaveBlock2Ptr->halfDamage = FALSE;
    gSaveBlock2Ptr->revealRule = TRUE;
    gSaveBlock2Ptr->announceRules = ANNOUNCE_RULES_ALWAYS;
    gSaveBlock2Ptr->concurrentRules = OPTIONS_CONCURRENT_RULES_3;
    gSaveBlock2Ptr->instaRuleTrigger = FALSE;
    gSaveBlock2Ptr->activateNoCritRule = FALSE;
    gSaveBlock2Ptr->harderTrainers = TRUE;
    gSaveBlock2Ptr->bossUpgrade = TRUE;
    gSaveBlock2Ptr->dayNightTint = FALSE;
    gSaveBlock2Ptr->rulesInfo = FALSE;

    // nuzlocke
    gSaveBlock2Ptr->permadeath = TRUE;
    gSaveBlock2Ptr->noBagInBattle = TRUE;
    gSaveBlock2Ptr->dupeClause = TRUE;
    gSaveBlock2Ptr->metLocClause = TRUE;
    gSaveBlock2Ptr->levelCaps = TRUE;

    memset(gSaveBlock3Ptr->metLocations, 0, 32);
    gSaveBlock3Ptr->metLocsInitialized = 1;
}

void SetNewGameMode(u8 mode)
{
    if (mode <= NEW_GAME_MODE_MASTERY)
        sNewGameMode = mode;
    else
        sNewGameMode = NEW_GAME_MODE_MYSTERY;
}

static void ClearPokedexFlags(void)
{
    gUnusedPokedexU8 = 0;
    memset(&gSaveBlock1Ptr->dexCaught, 0, sizeof(gSaveBlock1Ptr->dexCaught));
    memset(&gSaveBlock1Ptr->dexSeen, 0, sizeof(gSaveBlock1Ptr->dexSeen));
}

void ClearAllContestWinnerPics(void)
{
    s32 i;

    ClearContestWinnerPicsInContestHall();

    // Clear Museum paintings
    for (i = MUSEUM_CONTEST_WINNERS_START; i < NUM_CONTEST_WINNERS; i++)
        gSaveBlock1Ptr->contestWinners[i] = sContestWinnerPicDummy;
}

static void ClearFrontierRecord(void)
{
    CpuFill32(0, &gSaveBlock2Ptr->frontier, sizeof(gSaveBlock2Ptr->frontier));

    gSaveBlock2Ptr->frontier.opponentNames[0][0] = EOS;
    gSaveBlock2Ptr->frontier.opponentNames[1][0] = EOS;
}

static void WarpToTruck(void)
{
    SetWarpDestination(MAP_GROUP(MAP_INSIDE_OF_TRUCK), MAP_NUM(MAP_INSIDE_OF_TRUCK), WARP_ID_NONE, -1, -1);
    WarpIntoMap();
}

void Sav2_ClearSetDefault(void)
{
    ClearSav2();
    if (sNewGameMode == NEW_GAME_MODE_MASTERY)
        SetDefaultOptions_FlygonHG();
    else
        SetDefaultOptions();
    SetSaveVersionToCurrent();
}

void ResetMenuAndMonGlobals(void)
{
    gDifferentSaveFile = FALSE;
    ResetPokedexScrollPositions();
    ZeroPlayerPartyMons();
    ZeroEnemyPartyMons();
    ResetBagScrollPositions();
    ResetPokeblockScrollPositions();
}

void NewGameInitData(void)
{
    if (gSaveFileStatus == SAVE_STATUS_EMPTY || gSaveFileStatus == SAVE_STATUS_CORRUPT)
        RtcReset();

    gDifferentSaveFile = TRUE;
    if (sNewGameMode == NEW_GAME_MODE_MASTERY)
        SetDefaultOptions_FlygonHG();
    else
        SetDefaultOptions();
    SetSaveVersionToCurrent();
    gSaveBlock2Ptr->encryptionKey = 0;
    ZeroPlayerPartyMons();
    ZeroEnemyPartyMons();
    ResetPokedex();
    ClearFrontierRecord();
    ClearSav1();
    ClearSav3();
    ClearAllMail();
    gSaveBlock2Ptr->specialSaveWarpFlags = 0;
    gSaveBlock2Ptr->gcnLinkFlags = 0;
    gSaveBlock1Ptr->battleRuleRerollCounter = 0;
    gSaveBlock1Ptr->typeRerollCounter = 0;
    gSaveBlock1Ptr->bossRuleRerollCounter = 0;
    InitPlayerTrainerId();
    PlayTimeCounter_Reset();
    ClearPokedexFlags();
    InitEventData();
    ClearTVShowData();
    ResetGabbyAndTy();
    ClearSecretBases();
    ClearBerryTrees();
    SetMoney(&gSaveBlock1Ptr->money, 3000);
    SetCoins(0);
    ResetLinkContestBoolean();
    ResetGameStats();
    ClearAllContestWinnerPics();
    ClearPlayerLinkBattleRecords();
    InitSeedotSizeRecord();
    InitLotadSizeRecord();
    gPlayerPartyCount = 0;
    ZeroPlayerPartyMons();
    ResetPokemonStorageSystem();
    DeactivateAllRoamers();
    gSaveBlock1Ptr->registeredItem = ITEM_NONE;
    ClearBag();
    NewGameInitPCItems();
    ClearPokeblocks();
    ClearDecorationInventories();
    InitEasyChatPhrases();
    SetMauvilleOldMan();
    InitDewfordTrend();
    ResetFanClub();
    ResetLotteryCorner();
    WarpToTruck();
    RunScriptImmediately(EventScript_ResetAllMapFlags);
    ResetMiniGamesRecords();
    InitUnionRoomChatRegisteredTexts();
    InitLilycoveLady();
    ResetAllApprenticeData();
    ClearRankingHallRecords();
    InitMatchCallCounters();
    ClearMysteryGift();
    WipeTrainerNameRecords();
    ResetTrainerHillResults();
    ResetContestLinkResults();
    SetCurrentDifficultyLevel(DIFFICULTY_NORMAL);
    ResetItemFlags();
    ResetDexNav();
    ClearFollowerNPCData();

    //reset random type for all trainers
    for (int i = 0; i < TRAINERS_COUNT; i++)
    {
        gSaveBlock2Ptr->randomSpeciesType[i] = TYPE_NONE;
        gSaveBlock3Ptr->randomMoveType[i] = TYPE_NONE;
    }

    if (gSaveBlock2Ptr->revealRule)
        FlagSet(FLAG_REVEAL_RULE);
    if (gSaveBlock2Ptr->noBagInBattle)
        FlagSet(FLAG_NO_BAG_IN_BATTLE);
}

static void ResetMiniGamesRecords(void)
{
    CpuFill16(0, &gSaveBlock2Ptr->berryCrush, sizeof(struct BerryCrush));
    SetBerryPowder(&gSaveBlock2Ptr->berryCrush.berryPowderAmount, 0);
    ResetPokemonJumpRecords();
    CpuFill16(0, &gSaveBlock2Ptr->berryPick, sizeof(struct BerryPickingResults));
}

static void ResetItemFlags(void)
{
#if OW_SHOW_ITEM_DESCRIPTIONS == OW_ITEM_DESCRIPTIONS_FIRST_TIME
    memset(&gSaveBlock3Ptr->itemFlags, 0, sizeof(gSaveBlock3Ptr->itemFlags));
#endif
}

static void ResetDexNav(void)
{
#if USE_DEXNAV_SEARCH_LEVELS == TRUE
    memset(gSaveBlock3Ptr->dexNavSearchLevels, 0, sizeof(gSaveBlock3Ptr->dexNavSearchLevels));
#endif
    gSaveBlock3Ptr->dexNavChain = 0;
}

void IsFirstRun(void)
{
    if (gSaveBlock2Ptr->firstRun)
        VarSet(VAR_RESULT, TRUE);
    else
        VarSet(VAR_RESULT, FALSE);

    gSaveBlock2Ptr->firstRun = FALSE;
}
