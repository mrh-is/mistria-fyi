import { seasonOrdinal } from "#lib/engine/domain-primitives.js";
import type {
  PerkId,
  QuestId,
  Season,
  SkillId,
  TrackerData,
  VillagerId,
} from "#lib/types/tracker-data.js";
import type { QuestVisibility, VisibilityCondition } from "#lib/types/visibility.js";

import type { ReferenceCondition, VisibilityReferences } from "./references.js";
import { resolveReference } from "./references.js";

interface UserProgressionState {
  readonly hasUpperFloor: boolean;
  readonly heartLevels: Readonly<Partial<Record<VillagerId, number>>>;
  readonly isDating: boolean;
  readonly knownVillagers: ReadonlySet<VillagerId>;
  readonly marriedVillager: undefined | VillagerId;
  readonly mineFloor: number;
  readonly questVisibility: Readonly<Record<QuestId, QuestVisibility>>;
  readonly reachedSeason: Season;
  readonly references?: VisibilityReferences;
  readonly renown: number;
  readonly showSpoilers: boolean;
  readonly skillLevels: Readonly<Partial<Record<SkillId, number>>>;
  readonly stations?: TrackerData["stations"];
  readonly unlockedPerks: ReadonlySet<PerkId>;
}

type ConditionContext = Omit<
  UserProgressionState,
  "knownVillagers" | "questVisibility" | "showSpoilers"
> & {
  readonly isVillagerKnown: (villagerId: VillagerId) => boolean;
  readonly questStatus: (questId: QuestId) => QuestVisibility | undefined;
};

const isConditionVisible = (
  condition: undefined | VisibilityCondition,
  state: UserProgressionState,
): boolean =>
  state.showSpoilers ||
  evaluateCondition(condition, {
    ...state,
    isVillagerKnown: (villagerId) => state.knownVillagers.has(villagerId),
    questStatus: (questId) => state.questVisibility[questId],
  });

type ConditionByType = {
  readonly [Type in VisibilityCondition["type"]]: Extract<VisibilityCondition, { type: Type }>;
};

const evaluateConditionByType = <Type extends keyof ConditionByType>(
  type: Type,
  condition: ConditionByType[Type],
  state: ConditionContext,
): boolean => conditionEvaluators[type](condition, state);

const evaluateCondition = (
  condition: undefined | VisibilityCondition,
  state: ConditionContext,
): boolean => (condition ? evaluateConditionByType(condition.type, condition, state) : true);

/** A reference that resolves to nothing stays hidden, so broken data can't spoil anything. */
const evaluateReference = (condition: ReferenceCondition, state: ConditionContext): boolean => {
  const target = resolveReference(condition, state.references);
  return target !== undefined && evaluateCondition(target, state);
};

const conditionEvaluators: {
  [Type in keyof ConditionByType]: (
    condition: ConditionByType[Type],
    state: ConditionContext,
  ) => boolean;
} = {
  always: () => true,
  and: (condition, state) =>
    condition.conditions.every((nested) => evaluateCondition(nested, state)),
  biomeReached: evaluateReference,
  hasUpperFloor: (_condition, state) => state.hasUpperFloor,
  heartLevel: (condition, state) =>
    (state.heartLevels[condition.villagerId] ?? 0) >= condition.level,
  heartQuestLevel: evaluateReference,
  isDating: (_condition, state) => state.isDating,
  married: (condition, state) => state.marriedVillager === condition.villagerId,
  mineFloor: (condition, state) => state.mineFloor >= condition.floor,
  mountVisible: evaluateReference,
  or: (condition, state) => condition.conditions.some((nested) => evaluateCondition(nested, state)),
  perkTierReached: evaluateReference,
  perkUnlocked: (condition, state) => state.unlockedPerks.has(condition.perkId),
  previousTownRank: evaluateReference,
  questAvailable: (condition, state) => {
    const vis = state.questStatus(condition.questId);
    return vis === "available" || vis === "completed";
  },
  questCategoryVisible: evaluateReference,
  questCompleted: (condition, state) => state.questStatus(condition.questId) === "completed",
  reachedSeason: (condition, state) =>
    seasonOrdinal(state.reachedSeason) >= seasonOrdinal(condition.season),
  recipeVisible: evaluateReference,
  renownLevel: (condition, state) => state.renown >= condition.level,
  skillLevel: (condition, state) => (state.skillLevels[condition.skillId] ?? 0) >= condition.level,
  station: (condition, state) => {
    const station = state.stations?.[condition.stationId];
    return (
      station !== undefined &&
      (station.unlockQuestId === undefined ||
        state.questStatus(station.unlockQuestId) === "completed")
    );
  },
  storeUnlock: evaluateReference,
  villagerKnown: (condition, state) => state.isVillagerKnown(condition.villagerId),
};

export { evaluateCondition, isConditionVisible };
export type { ConditionByType, ConditionContext, UserProgressionState };
