import { seasonOrdinal } from "#lib/engine/domain-primitives.js";
import { applyEngagementCascade } from "#lib/engine/household-merge.js";
import { getSpouseId } from "#lib/engine/relationships.js";
import type {
  PerkId,
  QuestId,
  QuestType,
  Season,
  SkillId,
  TrackerData,
  VillagerId,
} from "#lib/types/tracker-data.js";
import type { ProgressState } from "#lib/types/user-progress.js";
import type { VisibilityCondition } from "#lib/types/visibility.js";
import type { Mutable } from "#lib/utils/mutable.js";
import { recordEntries } from "#lib/utils/record.js";

import { canPlanConditionMutations } from "./can-plan-condition.js";
import type { ConditionByType } from "./conditions.js";
import type { ReferenceCondition } from "./references.js";
import { resolveReference } from "./references.js";

type ConditionDraft = Pick<
  ProgressState,
  | "breakUpsDisabled"
  | "hasUpperFloor"
  | "heartLevels"
  | "mineFloor"
  | "questStates"
  | "reachedSeason"
  | "renown"
  | "skillLevels"
  | "unlockedPerks"
  | "villagerRelationships"
>;

type ConditionMutation =
  | { readonly floor: number; readonly type: "mineFloor" }
  | { readonly level: number; readonly skillId: SkillId; readonly type: "skillLevel" }
  | { readonly level: number; readonly type: "heartLevel"; readonly villagerId: VillagerId }
  | { readonly level: number; readonly type: "renownLevel" }
  | { readonly perkId: PerkId; readonly type: "perkUnlocked" }
  | { readonly questId: QuestId; readonly type: "questCompleted" }
  | { readonly season: Season; readonly type: "reachedSeason" }
  | { readonly type: "hasUpperFloor" }
  | { readonly type: "married"; readonly villagerId: VillagerId };

/** Plans intended progress changes without mutating the caller's state. Apply via store setters. */
const planConditionMutations = (
  condition: VisibilityCondition,
  completed: ProgressState,
  trackerData: TrackerData,
): ConditionMutation[] => {
  // Only these fields can be touched by prerequisite traversal; all other progress is read-only.
  const draft = {
    ...completed,
    heartLevels: { ...completed.heartLevels },
    questStates: { ...completed.questStates },
    skillLevels: { ...completed.skillLevels },
    unlockedPerks: new Set(completed.unlockedPerks),
    villagerRelationships: { ...completed.villagerRelationships },
  };
  planConditionMutationsInDraft(condition, draft, trackerData);
  const mutations: ConditionMutation[] = [];
  appendScalarMutations(draft, completed, mutations);
  appendLevelMutations(draft, completed, mutations);
  appendUnlockMutations(draft, completed, mutations);
  const spouse = getSpouseId(draft.villagerRelationships);
  if (spouse !== undefined && spouse !== getSpouseId(completed.villagerRelationships)) {
    mutations.push({ type: "married", villagerId: spouse });
  }
  return mutations;
};

const appendScalarMutations = (
  draft: ConditionDraft,
  completed: ProgressState,
  mutations: Mutable<ConditionMutation[]>,
): void => {
  if (draft.hasUpperFloor !== completed.hasUpperFloor) {
    mutations.push({ type: "hasUpperFloor" });
  }
  if (draft.mineFloor !== completed.mineFloor) {
    mutations.push({ floor: draft.mineFloor, type: "mineFloor" });
  }
  if (draft.renown !== completed.renown) {
    mutations.push({ level: draft.renown, type: "renownLevel" });
  }
  if (draft.reachedSeason !== completed.reachedSeason) {
    mutations.push({ season: draft.reachedSeason, type: "reachedSeason" });
  }
};

const appendLevelMutations = (
  draft: ConditionDraft,
  completed: ProgressState,
  mutations: Mutable<ConditionMutation[]>,
): void => {
  for (const [villagerId, level] of recordEntries(draft.heartLevels)) {
    if (level !== completed.heartLevels[villagerId]) {
      mutations.push({ level, type: "heartLevel", villagerId });
    }
  }
  for (const [skillId, level] of recordEntries(draft.skillLevels)) {
    if (level !== completed.skillLevels[skillId]) {
      mutations.push({ level, skillId, type: "skillLevel" });
    }
  }
};

const appendUnlockMutations = (
  draft: ConditionDraft,
  completed: ProgressState,
  mutations: Mutable<ConditionMutation[]>,
): void => {
  for (const perkId of draft.unlockedPerks) {
    if (!completed.unlockedPerks.has(perkId)) {
      mutations.push({ perkId, type: "perkUnlocked" });
    }
  }
  for (const [questId, value] of recordEntries(draft.questStates)) {
    if (value === "completed" && completed.questStates[questId] !== value) {
      mutations.push({ questId, type: "questCompleted" });
    }
  }
};

interface DraftContext {
  readonly completed: Mutable<ConditionDraft>;
  readonly trackerData: TrackerData;
}

const planConditionMutationsInDraftByType = <Type extends keyof ConditionByType>(
  type: Type,
  condition: ConditionByType[Type],
  context: DraftContext,
): void => {
  conditionPlanners[type](condition, context.completed, context.trackerData);
};

/** Mutates a private draft to preserve ordered prerequisite & OR-branch planning. */
const planConditionMutationsInDraft = (
  condition: VisibilityCondition,
  completed: Mutable<ConditionDraft>,
  trackerData: TrackerData,
): void => {
  planConditionMutationsInDraftByType(condition.type, condition, { completed, trackerData });
};

const planReference = (
  condition: ReferenceCondition,
  completed: Mutable<ConditionDraft>,
  trackerData: TrackerData,
): void => {
  const target = resolveReference(condition, trackerData);
  if (target) {
    planConditionMutationsInDraft(target, completed, trackerData);
  }
};

const conditionPlanners: {
  [Type in keyof ConditionByType]: (
    condition: ConditionByType[Type],
    completed: Mutable<ConditionDraft>,
    trackerData: TrackerData,
  ) => void;
} = {
  always: () => {},
  and: (condition, completed, trackerData) => {
    for (const sub of condition.conditions) {
      planConditionMutationsInDraft(sub, completed, trackerData);
    }
  },
  biomeReached: planReference,
  hasUpperFloor: (_condition, completed) => {
    completed.hasUpperFloor = true;
  },
  heartLevel: (condition, completed) => {
    completed.heartLevels[condition.villagerId] = Math.max(
      completed.heartLevels[condition.villagerId] ?? 0,
      condition.level,
    );
  },
  heartQuestLevel: planReference,
  isDating: () => {},
  married: (condition, completed) => {
    if (getSpouseId(completed.villagerRelationships) === undefined) {
      completed.villagerRelationships[condition.villagerId] = "married";
      applyEngagementCascade(completed.villagerRelationships, completed.breakUpsDisabled);
    }
  },
  mineFloor: (condition, completed) => {
    completed.mineFloor = Math.max(completed.mineFloor, condition.floor);
  },
  mountVisible: planReference,
  or: (condition, completed, trackerData) => {
    // The UI is expected to let the user pick a branch and call `planConditionMutations` with just
    // that branch. If handed the whole `or`, fall back to the first invertible branch.
    const branch =
      condition.conditions.find((child) => canPlanConditionMutations(child, trackerData)) ??
      condition.conditions.at(0);
    if (branch) {
      planConditionMutationsInDraft(branch, completed, trackerData);
    }
  },
  perkTierReached: planReference,
  perkUnlocked: (condition, completed) => {
    completed.unlockedPerks.add(condition.perkId);
  },
  previousTownRank: planReference,
  questAvailable: (condition, completed, trackerData) => {
    markQuestPrerequisitesCompleted(condition.questId, completed, trackerData);
  },
  questCategoryVisible: planReference,
  questCompleted: (condition, completed, trackerData) => {
    markQuestCompleted(condition.questId, completed, trackerData);
  },
  reachedSeason: (condition, completed) => {
    if (seasonOrdinal(condition.season) > seasonOrdinal(completed.reachedSeason)) {
      completed.reachedSeason = condition.season;
    }
  },
  recipeVisible: planReference,
  renownLevel: (condition, completed) => {
    completed.renown = Math.max(completed.renown, condition.level);
  },
  skillLevel: (condition, completed) => {
    completed.skillLevels[condition.skillId] = Math.max(
      completed.skillLevels[condition.skillId] ?? 0,
      condition.level,
    );
  },
  station: (condition, completed, trackerData) => {
    const questId = trackerData.stations[condition.stationId]?.unlockQuestId;
    if (questId !== undefined) {
      markQuestCompleted(questId, completed, trackerData);
    }
  },
  storeUnlock: planReference,
  villagerKnown: () => {},
};

const findQuestType = (questId: QuestId, trackerData: TrackerData): QuestType | undefined => {
  for (const [questType, quests] of recordEntries(trackerData.quests)) {
    if (questId in quests) {
      return questType;
    }
  }
  return undefined;
};

const markOrderedPredecessorsCompleted = (
  order: readonly QuestId[],
  questId: QuestId,
  {
    completed,
    trackerData,
  }: Readonly<{ completed: Mutable<ConditionDraft>; trackerData: TrackerData }>,
): void => {
  const index = order.indexOf(questId);
  if (index <= 0) {
    return;
  }
  for (let earlier = 0; earlier < index; earlier++) {
    markQuestCompleted(order[earlier], completed, trackerData);
  }
};

/** Marks `questId` completed, first recursively completing everything it's chained behind. */
const markQuestCompleted = (
  questId: QuestId,
  completed: Mutable<ConditionDraft>,
  trackerData: TrackerData,
): void => {
  if (completed.questStates[questId] === "completed") {
    return;
  }
  markQuestPrerequisitesCompleted(questId, completed, trackerData);
  completed.questStates[questId] = "completed";
};

const markQuestPrerequisitesCompleted = (
  questId: QuestId,
  completed: Mutable<ConditionDraft>,
  trackerData: TrackerData,
): void => {
  const questType = findQuestType(questId, trackerData);
  if (!questType) {
    return;
  }

  const order = trackerData.questOrder[questType];
  if (order) {
    markOrderedPredecessorsCompleted(order, questId, { completed, trackerData });
    return;
  }

  const quest = trackerData.quests[questType][questId];
  if (quest.visibility) {
    planConditionMutationsInDraft(quest.visibility, completed, trackerData);
  }
};

export { planConditionMutations };
export type { ConditionMutation };
