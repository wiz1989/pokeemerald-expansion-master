#ifndef GUARD_TRAINER_EXPORT_H
#define GUARD_TRAINER_EXPORT_H

void TrainerExport_Run(void);
u8 TrainerExport_CreateParty(struct Pokemon *party, u16 trainerId);
#ifdef TRAINER_EXPORT
struct TrainerMon;
struct Evolution;
u32 TrainerExport_GetGruntPool(u16 trainerId, const u16 **species);
u8 TrainerExport_CreateGruntParty(struct Pokemon *party, u16 trainerId, u16 species, u16 evolvedSpecies);
bool32 TrainerExport_IsEvolutionAllowed(const struct Evolution *evolution, u8 level, bool32 defeatedLilycoveRival);
void TrainerExport_RecordGenders(u32 slot, const struct TrainerMon *entry, u16 species, u32 personality, bool32 randomGender);
void TrainerExport_RecordAbilities(u32 slot, const struct TrainerMon *entry, u16 species, bool32 partner);
#endif

#endif // GUARD_TRAINER_EXPORT_H
