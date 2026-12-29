import { seasonOrdinal } from "#lib/engine/domain-primitives.js";
import { applyEngagementCascade, getSpouseId, isRomantic } from "#lib/engine/relationships.js";
import type {
  PerkId,
  QuestId,
  QuestType,
  Season,
  SkillId,
  TrackerData,
  VillagerId,
} from "#lib/types/tracker-data.js";
import type { ProgressState, QuestState } from "#lib/types/user-progress.js";
import type { QuestVisibility, VisibilityCondition } from "#lib/types/visibility.js";
import type { DeepReadonly } from "#lib/utils/deep-readonly.js";
import { recordEntries, recordKeys } from "#lib/utils/record.js";

interface UserProgressionState {
  hasUpperFloor: boolean;
  heartLevels: Partial<Record<VillagerId, number>>;
  isDating: boolean;
  knownVillagers: Set<VillagerId>;
  marriedVillager: undefined | VillagerId;
  mineFloor: number;
  questVisibility: Record<QuestId, QuestVisibility>;
  reachedSeason: Season;
  renown: number;
  showSpoilers: boolean;
  skillLevels: Readonly<Partial<Record<SkillId, number>>>;
  stations?: TrackerData["stations"];
  unlockedPerks: ReadonlySet<PerkId>;
}

const deriveProgressionState = (
  completed: DeepReadonly<ProgressState>,
  trackerData: TrackerData,
  showSpoilers: boolean,
): UserProgressionState => {
  const recorded = recordedProgressContext(completed, trackerData);
  const questVisibility = deriveQuestVisibility(completed, trackerData, recorded);
  // Discovery intentionally uses derived quest statuses but recorded heart levels. Unknown
  // villagers cannot recursively disclose one another during this pass.
  const discovery = questProgressContext(recorded, questVisibility);
  const villagerIds = recordKeys(trackerData.villagers);
  const knownVillagers = findKnownVillagers(trackerData, discovery, showSpoilers);
  const storedLevels = computeStoredHeartLevels(completed, trackerData);
  const heartLevels: Partial<Record<VillagerId, number>> = {};
  for (const villagerId of villagerIds) {
    heartLevels[villagerId] = knownVillagers.has(villagerId) ? (storedLevels[villagerId] ?? 0) : 0;
  }

  return {
    hasUpperFloor: recorded.hasUpperFloor,
    heartLevels,
    isDating: recorded.isDating,
    knownVillagers,
    marriedVillager: recorded.marriedVillager,
    mineFloor: recorded.mineFloor,
    questVisibility,
    reachedSeason: recorded.reachedSeason,
    renown: recorded.renown,
    showSpoilers,
    skillLevels: recorded.skillLevels,
    stations: trackerData.stations,
    unlockedPerks: recorded.unlockedPerks,
  };
};

const findKnownVillagers = (
  trackerData: TrackerData,
  discovery: ConditionContext,
  showSpoilers: boolean,
): Set<VillagerId> => {
  const knownVillagers = new Set<VillagerId>();
  for (const villagerId of recordKeys(trackerData.villagers)) {
    if (
      showSpoilers ||
      evaluateCondition(trackerData.villagers[villagerId].visibility, discovery)
    ) {
      knownVillagers.add(villagerId);
    }
  }

  return knownVillagers;
};

// ─── Core evaluator ─────────────────────────────────────────────────

const canPlanConditionMutations = (condition: VisibilityCondition): boolean => {
  switch (condition.type) {
    case "always":
    case "hasUpperFloor":
    case "heartLevel":
    case "married":
    case "mineFloor":
    case "perkUnlocked":
    case "questAvailable":
    case "questCompleted":
    case "reachedSeason":
    case "renownLevel":
    case "skillLevel":
    case "station": {
      return true;
    }
    case "and":
    case "or": {
      return condition.conditions.every(canPlanConditionMutations);
    }
    case "isDating":
    case "villagerKnown": {
      return false;
    }
  }
};

type ConditionContext = Omit<
  UserProgressionState,
  "knownVillagers" | "questVisibility" | "showSpoilers"
> & {
  isVillagerKnown: (villagerId: VillagerId) => boolean;
  questStatus: (questId: QuestId) => QuestVisibility | undefined;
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
  [Type in VisibilityCondition["type"]]: Extract<VisibilityCondition, { type: Type }>;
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

const conditionEvaluators: {
  [Type in keyof ConditionByType]: (
    condition: ConditionByType[Type],
    state: ConditionContext,
  ) => boolean;
} = {
  always: () => true,
  and: (condition, state) =>
    condition.conditions.every((nested) => evaluateCondition(nested, state)),
  hasUpperFloor: (_condition, state) => state.hasUpperFloor,
  heartLevel: (condition, state) =>
    (state.heartLevels[condition.villagerId] ?? 0) >= condition.level,
  isDating: (_condition, state) => state.isDating,
  married: (condition, state) => state.marriedVillager === condition.villagerId,
  mineFloor: (condition, state) => state.mineFloor >= condition.floor,
  or: (condition, state) => condition.conditions.some((nested) => evaluateCondition(nested, state)),
  perkUnlocked: (condition, state) => state.unlockedPerks.has(condition.perkId),
  questAvailable: (condition, state) => {
    const vis = state.questStatus(condition.questId);
    return vis === "available" || vis === "completed";
  },
  questCompleted: (condition, state) => state.questStatus(condition.questId) === "completed",
  reachedSeason: (condition, state) =>
    seasonOrdinal(state.reachedSeason) >= seasonOrdinal(condition.season),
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
  villagerKnown: (condition, state) => state.isVillagerKnown(condition.villagerId),
};

// ─── Invertibility & satisfaction ───────────────────────────────────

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
  | { floor: number; type: "mineFloor" }
  | { level: number; skillId: SkillId; type: "skillLevel" }
  | { level: number; type: "heartLevel"; villagerId: VillagerId }
  | { level: number; type: "renownLevel" }
  | { perkId: PerkId; type: "perkUnlocked" }
  | { questId: QuestId; type: "questCompleted" }
  | { season: Season; type: "reachedSeason" }
  | { type: "hasUpperFloor" }
  | { type: "married"; villagerId: VillagerId };

/** Plans intended progress changes without mutating the caller's state. Apply via store setters. */
const planConditionMutations = (
  condition: VisibilityCondition,
  completed: DeepReadonly<ProgressState>,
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
  completed: DeepReadonly<ProgressState>,
  mutations: ConditionMutation[],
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
  completed: DeepReadonly<ProgressState>,
  mutations: ConditionMutation[],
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
  completed: DeepReadonly<ProgressState>,
  mutations: ConditionMutation[],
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
  completed: ConditionDraft;
  trackerData: TrackerData;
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
  completed: ConditionDraft,
  trackerData: TrackerData,
): void => {
  planConditionMutationsInDraftByType(condition.type, condition, { completed, trackerData });
};

const conditionPlanners: {
  [Type in keyof ConditionByType]: (
    condition: ConditionByType[Type],
    completed: ConditionDraft,
    trackerData: TrackerData,
  ) => void;
} = {
  always: () => {},
  and: (condition, completed, trackerData) => {
    for (const sub of condition.conditions) {
      planConditionMutationsInDraft(sub, completed, trackerData);
    }
  },
  hasUpperFloor: (_condition, completed) => {
    completed.hasUpperFloor = true;
  },
  heartLevel: (condition, completed) => {
    completed.heartLevels[condition.villagerId] = Math.max(
      completed.heartLevels[condition.villagerId] ?? 0,
      condition.level,
    );
  },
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
  or: (condition, completed, trackerData) => {
    // The UI is expected to let the user pick a branch and call `planConditionMutations` with just
    // that branch. If handed the whole `or`, fall back to the first invertible branch.
    const branch =
      condition.conditions.find(canPlanConditionMutations) ?? condition.conditions.at(0);
    if (branch) {
      planConditionMutationsInDraft(branch, completed, trackerData);
    }
  },
  perkUnlocked: (condition, completed) => {
    completed.unlockedPerks.add(condition.perkId);
  },
  questAvailable: (condition, completed, trackerData) => {
    markQuestPrerequisitesCompleted(condition.questId, completed, trackerData);
  },
  questCompleted: (condition, completed, trackerData) => {
    markQuestCompleted(condition.questId, completed, trackerData);
  },
  reachedSeason: (condition, completed) => {
    if (seasonOrdinal(condition.season) > seasonOrdinal(completed.reachedSeason)) {
      completed.reachedSeason = condition.season;
    }
  },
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
  villagerKnown: () => {},
};

/** Scan completed story quests once, taking the maximum of all recorded & cascaded levels. */
const computeStoredHeartLevels = (
  completed: DeepReadonly<ProgressState>,
  trackerData: TrackerData,
): Partial<Record<VillagerId, number>> => {
  const levels = { ...completed.heartLevels };
  const raiseHeartLevels = (questId: QuestId, state: QuestState): void => {
    if (state !== "completed") {
      return;
    }
    if (!(questId in trackerData.quests.story)) {
      return;
    }
    const quest = trackerData.quests.story[questId];
    for (const change of quest.heartLevelChanges ?? []) {
      levels[change.villagerId] = Math.max(levels[change.villagerId] ?? 0, change.level);
    }
  };
  for (const [questId, state] of recordEntries(completed.questStates)) {
    raiseHeartLevels(questId, state);
  }
  return levels;
};

/** Recorded category gates require acquired quests & raw heart levels, independent of display. */
const recordedProgressContext = (
  completed: DeepReadonly<ProgressState>,
  trackerData: TrackerData,
): ConditionContext => {
  const context: ConditionContext = {
    hasUpperFloor: completed.hasUpperFloor,
    heartLevels: completed.heartLevels,
    isDating: recordKeys(completed.villagerRelationships).some((villagerId) =>
      isRomantic(completed.villagerRelationships, villagerId),
    ),
    isVillagerKnown: (villagerId) =>
      evaluateCondition(trackerData.villagers[villagerId].visibility, context),
    marriedVillager: getSpouseId(completed.villagerRelationships),
    mineFloor: completed.mineFloor,
    questStatus: (questId) => {
      const stored = completed.questStates[questId] ?? "none";
      switch (stored) {
        case "completed": {
          return "completed";
        }
        case "obtained": {
          return "available";
        }
        case "none": {
          return "unavailable";
        }
      }
    },
    reachedSeason: completed.reachedSeason,
    renown: completed.renown,
    skillLevels: completed.skillLevels,
    stations: trackerData.stations,
    unlockedPerks: completed.unlockedPerks,
  };
  return context;
};

/** Quest fixpoint & villager discovery use derived quest statuses without claiming known villagers. */
const questProgressContext = (
  recorded: ConditionContext,
  questVisibility: Record<QuestId, QuestVisibility>,
): ConditionContext => ({
  ...recorded,
  isVillagerKnown: () => false,
  questStatus: (questId) => questVisibility[questId],
});

/**
 * Quest visibility is independent of quest key order: quests the player has obtained or completed
 * are fixed by their state, and the rest start "unavailable" and are re-evaluated until nothing
 * changes. Every condition is monotone, so this reaches the least fixpoint; quests in a
 * prerequisite cycle stay "unavailable".
 */
const deriveQuestVisibility = (
  completed: DeepReadonly<ProgressState>,
  trackerData: TrackerData,
  recorded: ConditionContext,
): Record<QuestId, QuestVisibility> => {
  const { pending, questVisibility } = initialQuestVisibility(completed, trackerData);
  const derived = questProgressContext(recorded, questVisibility);
  const context = { completed, derived, recorded, trackerData };
  let changed = true;
  while (changed) {
    changed = updatePendingQuests(pending, questVisibility, context);
  }
  return questVisibility;
};

const initialQuestVisibility = (
  completed: DeepReadonly<ProgressState>,
  trackerData: TrackerData,
) => {
  const questVisibility: Record<QuestId, QuestVisibility> = {};
  const pending: [QuestId, QuestType][] = [];
  for (const [questType, quests] of recordEntries(trackerData.quests)) {
    for (const questId of recordKeys(quests)) {
      const userState: QuestState = completed.questStates[questId] ?? "none";
      questVisibility[questId] = recordedQuestVisibility(userState);
      if (userState !== "completed" && userState !== "obtained") {
        pending.push([questId, questType]);
      }
    }
  }
  return { pending, questVisibility };
};

const recordedQuestVisibility = (state: QuestState): QuestVisibility => {
  if (state === "completed") {
    return "completed";
  }
  return state === "obtained" ? "available" : "unavailable";
};

interface QuestVisibilityContext {
  completed: DeepReadonly<ProgressState>;
  derived: ConditionContext;
  recorded: ConditionContext;
  trackerData: TrackerData;
}

const updatePendingQuests = (
  pending: [QuestId, QuestType][],
  questVisibility: Record<QuestId, QuestVisibility>,
  context: QuestVisibilityContext,
): boolean => {
  let changed = false;
  for (const [questId, questType] of pending) {
    const visibility =
      questVisibility[questId] === "available"
        ? "available"
        : evaluateQuestPrerequisites(questId, questType, context);
    if (visibility !== questVisibility[questId]) {
      questVisibility[questId] = visibility;
      changed = true;
    }
  }
  return changed;
};

const evaluateOrderedChain = (
  order: QuestId[],
  questId: QuestId,
  {
    baseCondition,
    completed,
    recorded,
  }: {
    baseCondition: VisibilityCondition;
    completed: DeepReadonly<ProgressState>;
    recorded: ConditionContext;
  },
): QuestVisibility => {
  const index = order.indexOf(questId);
  if (index === -1) {
    return "unavailable";
  }
  if (!evaluateCondition(baseCondition, recorded)) {
    return "unavailable";
  }
  if (index === 0) {
    return "available";
  }
  const prevQuestId = order[index - 1];
  return completed.questStates[prevQuestId] === "completed" ? "available" : "unavailable";
};

const evaluateQuestPrerequisites = (
  questId: QuestId,
  questType: QuestType,
  { completed, derived, recorded, trackerData }: QuestVisibilityContext,
): QuestVisibility => {
  const order = trackerData.questOrder[questType];
  if (order) {
    const categoryVis = trackerData.categoryVisibility[questType] ?? { type: "always" as const };
    return evaluateOrderedChain(order, questId, {
      baseCondition: categoryVis,
      completed,
      recorded,
    });
  }

  const quest = trackerData.quests[questType][questId];
  if (!quest.visibility) {
    return "available";
  }

  return evaluateCondition(quest.visibility, derived) ? "available" : "unavailable";
};

// ─── Progression state derivation ───────────────────────────────────

const findQuestType = (questId: QuestId, trackerData: TrackerData): QuestType | undefined => {
  for (const [questType, quests] of recordEntries(trackerData.quests)) {
    if (questId in quests) {
      return questType;
    }
  }
  return undefined;
};

const markOrderedPredecessorsCompleted = (
  order: QuestId[],
  questId: QuestId,
  { completed, trackerData }: { completed: ConditionDraft; trackerData: TrackerData },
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
  completed: ConditionDraft,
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
  completed: ConditionDraft,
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

export {
  canPlanConditionMutations,
  deriveProgressionState,
  isConditionVisible,
  planConditionMutations,
};
export type { ConditionMutation, UserProgressionState };
