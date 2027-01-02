#ifndef GUARD_TRAINER_GUIDE_H
#define GUARD_TRAINER_GUIDE_H

#define TRAINER_GUIDE_SPLITS 10

// Each level cap applies until its flag is set.
extern const u16 gTrainerGuideLevelCapFlags[TRAINER_GUIDE_SPLITS];

void TrainerGuide_Update(void);
void TrainerGuide_SetBattle(u16 opponentA, u16 opponentB);
void TrainerGuide_UpdateBattleRules(void);

#endif // GUARD_TRAINER_GUIDE_H
