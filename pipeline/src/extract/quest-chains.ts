import type { QuestId, VillagerId } from "#lib/types/tracker-data.js";
import type { Mutable, Stateful } from "#lib/utils/mutable.js";
import { isRecord, lookup } from "#lib/utils/record.js";

import {
  childTables,
  expectStringArray,
  optionalField,
  tableAt,
  tablesIn,
} from "../data-shapes.js";
import { toQuestId } from "../ids.js";
import { STORY_PREREQUISITE_OVERRIDES } from "../overrides/game-facts.js";
import type { ParsedGameData } from "../parse/parse-fiddle.js";
import type { RequirementExpression } from "../parse/requirements.js";
import { buildRequirementDefinitions, parseRequirements } from "../parse/requirements.js";
import { extractHeartChain } from "./heart-quest-chain.js";

interface QuestChainData {
  /** Cooking quest order, from `tali_registry`. */
  readonly cooking: readonly QuestId[];
  readonly crown: readonly QuestId[];
  readonly fetch: Readonly<Record<QuestId, RequirementExpression>>;
  readonly heart: Readonly<
    Record<
      VillagerId,
      readonly {
        readonly heartLevel: number;
        readonly prerequisiteQuest?: QuestId;
        readonly questId: QuestId;
      }[]
    >
  >;
  /** Mission quest order, from `stillwell_registry`. */
  readonly mission: readonly QuestId[];
  readonly story: Readonly<Record<QuestId, { readonly prerequisites: Mutable<QuestId[]> }>>;
}

const summarizeQuestChains = ({
  cooking,
  crown,
  fetch,
  heart,
  mission,
  story,
}: QuestChainData): QuestChainData => {
  console.log(
    `  Quest chains: ${Object.keys(story).length} story, ${Object.keys(heart).length} heart villagers, ` +
      `${crown.length} crown, ${mission.length} mission, ${cooking.length} cooking,` +
      `${Object.keys(fetch).length} fetch`,
  );

  return { cooking, crown, fetch, heart, mission, story };
};

/**
 * Walks four data sources to build the raw quest-chain skeleton the app's `deriveProgressionState`
 * uses to gate unavailable content: story prerequisites and heart-level chains come from
 * `letters.toml`, crown/mission/cooking ordering comes from their registry files' `order` arrays,
 * and fetch-quest requirements come from `request_board.toml`. Fetch requirements are left as raw
 * `RequirementExpression` trees — `assignEntityVisibility` resolves them into
 * `VisibilityCondition`.
 */
const extractQuestChains = (fiddle: ParsedGameData): QuestChainData => {
  const questGroups = tableAt(fiddle, "quests");
  const letters = tableAt(fiddle, "letters");
  const cutscenes = tableAt(fiddle, "cutscenes");

  const story = extractStoryChain(questGroups, letters, cutscenes);
  const heart = extractHeartChain(letters, questGroups);
  const crown = extractRegistryOrder(questGroups, "crown_registry");
  const mission = extractRegistryOrder(questGroups, "stillwell_registry");
  const cooking = extractRegistryOrder(questGroups, "tali_registry");
  const fetch = extractFetchChain(fiddle, questGroups);

  return summarizeQuestChains({ cooking, crown, fetch, heart, mission, story });
};

/**
 * A letter's `completed_quest` requirement may be a bare quest ID string or an object with a
 * `quest` field (plus e.g. `days_after`); either form resolves to the same prerequisite ID.
 */
const extractCompletedQuestId = (requirements: unknown): QuestId | undefined => {
  if (!isRecord(requirements)) {
    return undefined;
  }
  const completedQuest = requirements.completed_quest;
  if (typeof completedQuest === "string") {
    return toQuestId(completedQuest);
  }
  if (isRecord(completedQuest)) {
    const { quest } = completedQuest;
    if (typeof quest === "string") {
      return toQuestId(quest);
    }
  }
  return undefined;
};

const readFetchRequirementDefinitions = (fiddle: ParsedGameData) => {
  const requirementsData = tableAt(fiddle, "requirements");
  return requirementsData
    ? buildRequirementDefinitions(requirementsData)
    : { namedRequirements: {}, primitivePredicates: new Set<string>() };
};

const collectFetchQuestRequirements = (
  requestBoard: Readonly<Record<string, unknown>>,
  fiddle: ParsedGameData,
  fetch: Stateful<Record<QuestId, RequirementExpression>>,
): void => {
  const { namedRequirements, primitivePredicates } = readFetchRequirementDefinitions(fiddle);

  const realRequests = childTables(requestBoard).filter(([questId]) => questId !== "default");
  for (const [questId, entry] of realRequests) {
    const { requirements } = entry;
    const expression = parseRequirements(
      requirements,
      { namedRequirements, primitivePredicates },
      {
        entityId: questId,
        fieldPath: "requirements",
        sourcePath: "quests/request_board.toml",
      },
    );
    fetch[toQuestId(questId)] = expression;
  }
};

const extractFetchChain = (
  fiddle: ParsedGameData,
  questGroups: Readonly<Record<string, unknown>> | undefined,
): Record<QuestId, RequirementExpression> => {
  const fetch: Record<QuestId, RequirementExpression> = {};
  const requestBoard = tableAt(questGroups, "request_board");
  if (!requestBoard) {
    return fetch;
  }

  collectFetchQuestRequirements(requestBoard, fiddle, fetch);
  return fetch;
};

const extractRegistryOrder = (
  questGroups: Readonly<Record<string, unknown>> | undefined,
  registryKey: string,
): QuestId[] => {
  const order = optionalField(tableAt(questGroups, registryKey), "order", expectStringArray);
  return (order ?? []).map((id) => toQuestId(id));
};

const storyQuestsFromTrigger = (
  entry: Readonly<Record<string, unknown>>,
  story: QuestChainData["story"],
): string[] => {
  const questToStart = entry.quest_to_start;
  const questToProgress = entry.quest_to_progress;
  const candidates = Array.isArray(questToStart)
    ? [...(questToStart as unknown[]), questToProgress]
    : [questToStart, questToProgress];

  return candidates.filter((id): id is string => typeof id === "string" && id in story);
};

const addTriggeredPrerequisites = (
  triggeredQuestIds: readonly string[],
  prerequisiteId: QuestId,
  story: QuestChainData["story"],
): void => {
  for (const questId of triggeredQuestIds) {
    const chainEntry = story[toQuestId(questId)];
    if (!chainEntry.prerequisites.includes(prerequisiteId)) {
      chainEntry.prerequisites.push(prerequisiteId);
    }
  }
};

const collectStoryPrerequisites = (
  {
    letters,
    cutscenes,
  }: Readonly<{
    cutscenes: Readonly<Record<string, unknown>> | undefined;
    letters: Readonly<Record<string, unknown>> | undefined;
  }>,
  story: QuestChainData["story"],
): void => {
  for (const source of [letters, cutscenes].filter((table) => table !== undefined)) {
    const addPrerequisites = (entry: Readonly<Record<string, unknown>>): void => {
      const triggeredQuestIds = storyQuestsFromTrigger(entry, story);
      if (triggeredQuestIds.length === 0) {
        return;
      }

      const prerequisiteId = extractCompletedQuestId(entry.requirements);
      if (prerequisiteId === undefined) {
        return;
      }

      addTriggeredPrerequisites(triggeredQuestIds, prerequisiteId, story);
    };
    for (const entry of tablesIn(Object.values(source))) {
      addPrerequisites(entry);
    }
  }
};

/**
 * Hardcoded story-quest prerequisites for quests whose triggering mechanism (cutscene, quest
 * reward, or location gate) can't be extracted from letters or cutscene `completed_quest` fields.
 * Each entry maps a quest to the quest(s) that must be completed before it becomes available.
 */
const applyStoryPrerequisiteOverrides = (story: QuestChainData["story"]): void => {
  const addPrerequisiteOverride = (questId: string, prerequisites: readonly QuestId[]): void => {
    const chainEntry = lookup(story, toQuestId(questId));
    if (!chainEntry) {
      return;
    }
    for (const prereq of prerequisites) {
      if (!chainEntry.prerequisites.includes(prereq)) {
        chainEntry.prerequisites.push(prereq);
      }
    }
  };
  for (const [questId, prerequisites] of Object.entries(STORY_PREREQUISITE_OVERRIDES)) {
    addPrerequisiteOverride(questId, prerequisites);
  }
};

/**
 * Story-quest IDs come from the `story_quests` quest group; every one gets a `story` entry, with
 * prerequisites populated from three sources:
 *
 * 1. Letters whose `quest_to_start`/`quest_to_progress` points at a story quest and whose
 *    `requirements.completed_quest` names the prerequisite.
 * 2. Cutscenes with the same `quest_to_start`/`quest_to_progress` + `completed_quest` pattern.
 * 3. `STORY_PREREQUISITE_OVERRIDES` for quests whose prerequisites can't be extracted from data
 *    (e.g. quests started by cutscenes without `completed_quest`, or by quest rewards).
 */
const extractStoryChain = (
  questGroups: Readonly<Record<string, unknown>> | undefined,
  letters: Readonly<Record<string, unknown>> | undefined,
  cutscenes: Readonly<Record<string, unknown>> | undefined,
): Record<QuestId, { prerequisites: QuestId[] }> => {
  const story: Record<QuestId, { prerequisites: QuestId[] }> = {};

  const storyQuestIds = Object.keys(tableAt(questGroups, "story_quests") ?? {}).filter(
    (questId) => questId !== "default",
  );
  for (const questId of storyQuestIds) {
    story[toQuestId(questId)] = { prerequisites: [] };
  }

  collectStoryPrerequisites({ cutscenes, letters }, story);
  applyStoryPrerequisiteOverrides(story);
  return story;
};

export { extractQuestChains };
export type { QuestChainData };
