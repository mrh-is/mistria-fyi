import type { QuestId, QuestType, TrackerData } from "#lib/types/tracker-data.js";
import type { ProgressState, QuestState } from "#lib/types/user-progress.js";
import type { QuestVisibility, VisibilityCondition } from "#lib/types/visibility.js";
import type { Mutable } from "#lib/utils/mutable.js";
import { recordEntries, recordKeys } from "#lib/utils/record.js";

import type { ConditionContext } from "./conditions.js";
import { evaluateCondition } from "./conditions.js";

/** Quest fixpoint & villager discovery use derived quest statuses without claiming known villagers. */
const questProgressContext = (
  recorded: ConditionContext,
  questVisibility: Readonly<Record<QuestId, QuestVisibility>>,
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
  completed: ProgressState,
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

const initialQuestVisibility = (completed: ProgressState, trackerData: TrackerData) => {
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
  readonly completed: ProgressState;
  readonly derived: ConditionContext;
  readonly recorded: ConditionContext;
  readonly trackerData: TrackerData;
}

const updatePendingQuests = (
  pending: readonly (readonly [QuestId, QuestType])[],
  questVisibility: Mutable<Record<QuestId, QuestVisibility>>,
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
  order: readonly QuestId[],
  questId: QuestId,
  {
    baseCondition,
    completed,
    recorded,
  }: Readonly<{
    baseCondition: VisibilityCondition;
    completed: ProgressState;
    recorded: ConditionContext;
  }>,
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

export { deriveQuestVisibility, questProgressContext };
