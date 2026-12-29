import { getSpouseId, isRomantic } from "#lib/engine/relationships.js";
import type { QuestId, TrackerData, VillagerId } from "#lib/types/tracker-data.js";
import type { ProgressState, QuestState } from "#lib/types/user-progress.js";
import type { DeepReadonly } from "#lib/utils/deep-readonly.js";
import { recordEntries, recordKeys } from "#lib/utils/record.js";

import type { ConditionContext, UserProgressionState } from "./visibility/conditions.js";
import { evaluateCondition } from "./visibility/conditions.js";
import { deriveQuestVisibility, questProgressContext } from "./visibility/quests.js";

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

export { deriveProgressionState };
