import { trackerData } from "#lib/data/index.js";
import { availableDefaultRecipeIds } from "#lib/engine/quest-rewards.js";
import type { QuestId, RecipeId, TrackerData } from "#lib/types/tracker-data.js";
import type { QuestState } from "#lib/types/user-progress.js";
import type { Mutable } from "#lib/utils/mutable.js";
import { recordEntries } from "#lib/utils/record.js";

import type { DiagnosticIdSource } from "../diagnostic-id-sources.js";
import type { SaveSection } from "../save-bundle.js";
import { isSaveSection } from "../save-bundle.js";
import type { Collector } from "./collector.js";
import type { SectionReader } from "./section-reader.js";
import { reportUnreadableEntries } from "./section-reader.js";

interface RankQuestProgress {
  readonly facts: SaveSection | undefined;
  readonly foundQuests: Mutable<Record<string, QuestState>>;
  readonly renown: number | undefined;
}

const readTownRankQuest = (
  {
    questId,
    quest,
  }: Readonly<{ quest: TrackerData["quests"]["story"][QuestId]; questId: QuestId }>,
  { facts, foundQuests, renown }: RankQuestProgress,
  collector: Collector,
) => {
  if (quest.townRankLevel === undefined) {
    return false;
  }
  const key = `quest_${questId}_complete`;
  const completedFact = facts?.[key];
  const completed =
    (renown !== undefined && renown >= quest.townRankLevel) ||
    completedFact === true ||
    completedFact === 1;
  if (completed) {
    foundQuests[questId] = "completed";
  }
  if (
    completedFact !== undefined &&
    completedFact !== true &&
    completedFact !== false &&
    completedFact !== 0 &&
    completedFact !== 1
  ) {
    collector.report({ code: "invalid-value", path: `gamedata.t2_world_facts.${key}` }, [
      "questStates",
    ]);
  }
  return completed;
};

const readRankCompletions = (progress: RankQuestProgress, collector: Collector) => {
  // Rank quests arrived after older saves had already passed their targets. Their native stage
  // thresholds recover those completions; explicit journal/fact evidence stays additive.
  let readRankCompletion = progress.renown !== undefined;
  for (const [questId, quest] of recordEntries(trackerData.quests.story)) {
    readRankCompletion =
      readTownRankQuest({ quest, questId }, progress, collector) || readRankCompletion;
  }
  return readRankCompletion;
};

const readQuestProgress = (
  quests: SectionReader,
  { facts, renown }: Pick<RankQuestProgress, "facts" | "renown">,
  collector: Collector,
) => {
  // ── Quest completion (from quests.json) ──
  // Completed quests import as "completed" and active quests as "obtained". A quest listed in
  // both keeps "completed", matching mergeFromSave's rule that a merge never lowers a quest.
  const validQuests = new Set<string>(
    Object.values(trackerData.quests).flatMap((category) => Object.keys(category)),
  );
  const foundQuests: Record<string, QuestState> = {};
  const importQuests = (
    ids: readonly string[] | undefined,
    path: DiagnosticIdSource,
    questState: QuestState,
  ) => {
    for (const id of ids ?? []) {
      if (!validQuests.has(id)) {
        collector.report({ code: "unknown-id", id, path }, ["questStates"]);
      } else if (foundQuests[id] !== "completed") {
        foundQuests[id] = questState;
      }
    }
    return ids !== undefined;
  };
  const readCompleted = importQuests(
    quests.stringList("completed_quests", ["questStates"]),
    "quests.completed_quests",
    "completed",
  );
  const readActive = importQuests(
    readActiveQuestNames(quests.value("active_quests"), collector),
    "quests.active_quests",
    "obtained",
  );
  const readRankCompletion = readRankCompletions({ facts, foundQuests, renown }, collector);
  const questStates = readCompleted || readActive || readRankCompletion ? foundQuests : undefined;
  return { foundQuests, questStates };
};

const creditQuestRecipes = (
  almanacRecipes: Mutable<Set<RecipeId>>,
  foundQuests: Readonly<Record<string, QuestState>>,
) => {
  for (const id of availableDefaultRecipeIds((questId) => foundQuests[questId] === "completed")) {
    almanacRecipes.add(id);
  }
};

/** Quest IDs from `quests.active_quests`, a list of `{ quest_name }` objects. */
const readActiveQuestNames = (raw: unknown, collector: Collector): string[] | undefined => {
  const path = "quests.active_quests";
  if (raw === undefined) {
    collector.report({ code: "absent", path }, ["questStates"]);
    return undefined;
  }
  if (!Array.isArray(raw)) {
    collector.report({ code: "not-a-list", path }, ["questStates"]);
    return undefined;
  }
  const names = activeQuestNames(raw);
  reportUnreadableEntries(raw.length - names.length, { fields: ["questStates"], path }, collector);
  return names;
};

const activeQuestNames = (entries: readonly unknown[]): string[] => {
  const names: string[] = [];
  for (const entry of entries) {
    const name = isSaveSection(entry) ? entry.quest_name : undefined;
    if (typeof name === "string") {
      names.push(name);
    }
  }
  return names;
};

export { creditQuestRecipes, readQuestProgress };
