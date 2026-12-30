#include "global.h"

// Lets the trainer guide's mGBA script find live data in any build.
// The script searches the start of the ROM for the magic, so keep the layout in
// sync with tools/trainer_guide/web/trainer_guide.lua.
struct TrainerGuideHeader
{
    /*0x00*/ char magic[8];
    /*0x08*/ u8 versionMajor;
    /*0x09*/ u8 versionMinor;
    /*0x0A*/ u8 versionPatch;
    /*0x0B*/ u8 padding;
    /*0x0C*/ struct SaveBlock1 **saveBlock1;
};

__attribute__((section(".text.header_rhh"))) USED static const struct TrainerGuideHeader sTrainerGuideHeader =
{
    .magic = "TGUIDE1",
    .versionMajor = GAME_VERSION_MAJOR,
    .versionMinor = GAME_VERSION_MINOR,
    .versionPatch = GAME_VERSION_PATCH,
    .saveBlock1 = &gSaveBlock1Ptr,
};
