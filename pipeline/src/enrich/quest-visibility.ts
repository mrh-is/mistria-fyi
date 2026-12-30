import type { QuestId, QuestType, TrackerData } from "#lib/types/tracker-data.js";
import type { VisibilityCondition } from "#lib/types/visibility.js";
import type { Mutable, Stateful } from "#lib/utils/mutable.js";
import { lookup, recordEntries } from "#lib/utils/record.js";

import { resolveToVisibility } from "../acquisition/requirement-projector.js";
import type { CutsceneQuestMap } from "../extract/cutscene-quest-entry.js";
import type { QuestChainData } from "../extract/quest-chains.js";
import { toQuestId, toVillagerId } from "../ids.js";
import { CROWN_QUEST_GATE } from "../overrides/game-facts.js";
import type { RequirementExpression } from "../parse/requirements.js";
import type { EditableTrackerData } from "./editable-tracker-data.js";
import { andSimplify } from "./source-visibility.js";
import { ALWAYS_VISIBLE, simplifyCondition } from "./visibility-condition.js";

/**
 * Crown requests start once Town Rank reaches Iron Star (renown level 40). The game then waits a
 * few days before the first request and offers one per week; visibility ignores that cooldown.
 */
const CROWN_QUEST_RENOWN_LEVEL = CROWN_QUEST_GATE.value;

interface QuestVisibilityInputs {
  readonly cutsceneMap: CutsceneQuestMap;
  readonly questChains: QuestChainData;
}

/** Hardcoded category visibility gates (see pipeline/README.md, reviewed game facts). */
const extractCategoryVisibility = (): Record<string, VisibilityCondition> => ({
  cooking: { type: "villagerKnown", villagerId: toVillagerId("taliferro") },
  crown: { level: CROWN_QUEST_RENOWN_LEVEL, type: "renownLevel" },
  fetch: ALWAYS_VISIBLE,
  heart: ALWAYS_VISIBLE,
  mission: { type: "villagerKnown", villagerId: toVillagerId("stillwell") },
  story: ALWAYS_VISIBLE,
});

/**
 * Resolves the request board's raw `RequirementExpression` fetch-quest requirements (
 * `questChains.fetch`, already extracted by the caller) into `VisibilityCondition`s via the requirement
 * resolver.
 */
const extractFetchQuestVisibility = (
  fetchRequirements: Readonly<Record<QuestId, RequirementExpression>>,
  cutsceneMap: CutsceneQuestMap,
): Record<QuestId, VisibilityCondition> => {
  const result: Record<QuestId, VisibilityCondition> = {};
  for (const [questId, expression] of Object.entries(fetchRequirements)) {
    result[toQuestId(questId)] = simplifyCondition(resolveToVisibility(expression, cutsceneMap));
  }
  return result;
};

const assignOrderedChain = (
  questGroup: Readonly<Record<QuestId, Stateful<{ visibility?: VisibilityCondition }>>> | undefined,
  order: readonly QuestId[],
  questType: QuestType,
): void => {
  if (!questGroup) {
    return;
  }
  const baseCondition: VisibilityCondition = { questType, type: "questCategoryVisible" };
  const gateQuest = (index: number, questId: QuestId): void => {
    const quest = lookup(questGroup, questId);
    if (!quest) {
      return;
    }
    quest.visibility =
      index === 0
        ? baseCondition
        : andSimplify([baseCondition, { questId: order[index - 1], type: "questCompleted" }]);
  };
  for (const [index, questId] of order.entries()) {
    gateQuest(index, questId);
  }
};

const addPreviousRankGate = (
  { questId, townRankLevel }: Readonly<{ questId: QuestId; townRankLevel: number | undefined }>,
  townRanks: TrackerData["renown"]["townRanks"],
  conditions: Mutable<VisibilityCondition[]>,
): void => {
  if (townRankLevel !== undefined) {
    const targetIndex = townRanks.findIndex((rank) => rank.levels.start === townRankLevel);
    const previousRank = targetIndex > 0 ? townRanks.at(targetIndex - 1) : undefined;
    if (!previousRank) {
      throw new Error(`Town rank quest "${questId}" has no preceding town rank`);
    }
    conditions.push({ questId, type: "previousTownRank" });
  }
};

const assignStoryQuestVisibility = (
  trackerData: EditableTrackerData,
  story: QuestChainData["story"],
): void => {
  for (const [questId, quest] of recordEntries(trackerData.quests.story)) {
    const prerequisites = lookup(story, questId)?.prerequisites ?? [];
    const conditions: VisibilityCondition[] = prerequisites.map((prereq) => ({
      questId: prereq,
      type: "questCompleted",
    }));
    addPreviousRankGate(
      { questId, townRankLevel: quest.townRankLevel },
      trackerData.renown.townRanks,
      conditions,
    );
    quest.visibility = andSimplify(conditions);
  }
};

const assignHeartQuestVisibility = (
  trackerData: EditableTrackerData,
  heart: QuestChainData["heart"],
): void => {
  for (const [villagerId, entries] of Object.entries(heart)) {
    const gateHeartQuest = (
      entry: Readonly<{
        heartLevel: number;
        prerequisiteQuest?: QuestId | undefined;
        questId: QuestId;
      }>,
    ): void => {
      const quest = lookup(trackerData.quests.heart, entry.questId);
      if (!quest) {
        return;
      }
      quest.heartLevel = entry.heartLevel;
      const conditions: VisibilityCondition[] = [
        { type: "villagerKnown", villagerId: toVillagerId(villagerId) },
        {
          questId: entry.questId,
          type: "heartQuestLevel",
          villagerId: toVillagerId(villagerId),
        },
      ];
      if (entry.prerequisiteQuest !== undefined) {
        conditions.push({ questId: entry.prerequisiteQuest, type: "questCompleted" });
      }
      quest.visibility = andSimplify(conditions);
    };
    for (const entry of entries) {
      gateHeartQuest(entry);
    }
  }
};

const assignQuestVisibility = (
  trackerData: EditableTrackerData,
  cutsceneMap: CutsceneQuestMap,
  chains: QuestChainData,
): void => {
  assignStoryQuestVisibility(trackerData, chains.story);

  assignHeartQuestVisibility(trackerData, chains.heart);

  const fetchVisibility = extractFetchQuestVisibility(chains.fetch, cutsceneMap);
  for (const [questId, quest] of Object.entries(trackerData.quests.fetch)) {
    quest.visibility = fetchVisibility[toQuestId(questId)] ?? ALWAYS_VISIBLE;
  }

  assignOrderedChain(trackerData.quests.crown, chains.crown, "crown");
  assignOrderedChain(trackerData.quests.mission, chains.mission, "mission");
  assignOrderedChain(trackerData.quests.cooking, chains.cooking, "cooking");
};

export {
  assignQuestVisibility,
  CROWN_QUEST_RENOWN_LEVEL,
  extractCategoryVisibility,
  extractFetchQuestVisibility,
};
export type { QuestVisibilityInputs };
