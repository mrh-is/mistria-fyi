import type { QuestId, VillagerId } from "#lib/types/tracker-data.js";
import { isRecord, lookup } from "#lib/utils/record.js";

import {
  childTables,
  expectStringArray,
  optionalField,
  tableAt,
  tablesIn,
} from "../data-shapes.js";
import { appendToMultimap } from "../extractor-helpers.js";
import { toQuestId, toVillagerId } from "../ids.js";
import { STORY_PREREQUISITE_OVERRIDES } from "../overrides/game-facts.js";
import type { ParsedGameData } from "../parse/parse-fiddle.js";
import { buildRequirementDefinitions, parseRequirements } from "../parse/requirements.js";
import type { RequirementExpression } from "../parse/requirements.js";

interface QuestChainData {
  /** Cooking quest order, from `tali_registry`. */
  cooking: QuestId[];
  crown: QuestId[];
  fetch: Record<QuestId, RequirementExpression>;
  heart: Record<
    VillagerId,
    { heartLevel: number; prerequisiteQuest?: QuestId; questId: QuestId }[]
  >;
  /** Mission quest order, from `stillwell_registry`. */
  mission: QuestId[];
  story: Record<QuestId, { prerequisites: QuestId[] }>;
}

interface HeartChainEntry {
  heartLevel: number;
  questId: QuestId;
  villagerId: VillagerId;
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
  requestBoard: Record<string, unknown>,
  fiddle: ParsedGameData,
  fetch: Record<QuestId, RequirementExpression>,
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
  questGroups: Record<string, unknown> | undefined,
): Record<QuestId, RequirementExpression> => {
  const fetch: Record<QuestId, RequirementExpression> = {};
  const requestBoard = tableAt(questGroups, "request_board");
  if (!requestBoard) {
    return fetch;
  }

  collectFetchQuestRequirements(requestBoard, fiddle, fetch);
  return fetch;
};

const addHeartChainQuest = (
  questId: string,
  requirements: Record<string, unknown>,
  entriesByVillager: Map<VillagerId, HeartChainEntry[]>,
): void => {
  const reachedHeartLevel = requirements.reached_heart_level;
  if (!isRecord(reachedHeartLevel)) {
    return;
  }

  const [villagerId, level] = Object.entries(reachedHeartLevel).at(0) ?? [];
  if (villagerId === undefined || typeof level !== "number") {
    return;
  }

  appendToMultimap(entriesByVillager, toVillagerId(villagerId), {
    heartLevel: level,
    questId: toQuestId(questId),
    villagerId: toVillagerId(villagerId),
  });
};

const collectLetterHeartQuests = (
  letters: Record<string, unknown> | undefined,
  entriesByVillager: Map<VillagerId, HeartChainEntry[]>,
): void => {
  if (letters) {
    const addLetterQuest = (letterId: string, letter: Record<string, unknown>): void => {
      if (letterId === "default") {
        return;
      }

      const questId = letter.quest_to_start;
      if (typeof questId !== "string") {
        return;
      }

      const { requirements } = letter;
      if (!isRecord(requirements)) {
        return;
      }
      addHeartChainQuest(questId, requirements, entriesByVillager);
    };
    for (const [letterId, letter] of childTables(letters)) {
      addLetterQuest(letterId, letter);
    }
  }
};

const collectBoardHeartQuests = (
  questGroups: Record<string, unknown> | undefined,
  entriesByVillager: Map<VillagerId, HeartChainEntry[]>,
): void => {
  const requestBoard = tableAt(questGroups, "request_board");
  if (requestBoard) {
    const addRequestQuest = (questId: string, entry: Record<string, unknown>): void => {
      if (questId === "default") {
        return;
      }

      const requirements = tableAt(entry, "requirements");
      if (!requirements) {
        return;
      }
      addHeartChainQuest(questId, requirements, entriesByVillager);
    };
    for (const [questId, entry] of childTables(requestBoard)) {
      addRequestQuest(questId, entry);
    }
  }
};

const uniqueHeartQuests = (rawEntries: HeartChainEntry[]): HeartChainEntry[] => {
  // Some Villagers have alternate letter variants (e.g. branching by a world-state flag) that gate
  // the same quest at the same heart level; collapse those duplicates before chaining.
  const seen = new Set<string>();
  return rawEntries.filter((entry) => {
    const key = `${entry.heartLevel}:${entry.questId}`;
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
};

/**
 * Groups heart-level letters by the villager key named in the letter's own `reached_heart_level`
 * requirement, not the triggered quest's `npc_for_icon` — the two diverge for cross-villager gates
 * like Landen's "Bird Song", which is gated on Ryis's heart level.
 */
const extractHeartChain = (
  letters: Record<string, unknown> | undefined,
  questGroups: Record<string, unknown> | undefined,
): Record<VillagerId, { heartLevel: number; prerequisiteQuest?: QuestId; questId: QuestId }[]> => {
  const entriesByVillager = new Map<VillagerId, HeartChainEntry[]>();

  collectLetterHeartQuests(letters, entriesByVillager);
  collectBoardHeartQuests(questGroups, entriesByVillager);
  const heart: Record<
    VillagerId,
    { heartLevel: number; prerequisiteQuest?: QuestId; questId: QuestId }[]
  > = {};

  for (const [villagerId, rawEntries] of entriesByVillager) {
    const entries = uniqueHeartQuests(rawEntries);
    // Quests below this level don't wait for the one before.
    const FIRST_CHAINED_HEART_LEVEL = 4;
    entries.sort((left, right) => left.heartLevel - right.heartLevel);
    heart[villagerId] = entries.map((entry, index) => {
      if (entry.heartLevel < FIRST_CHAINED_HEART_LEVEL || index === 0) {
        return { heartLevel: entry.heartLevel, questId: entry.questId };
      }
      return {
        heartLevel: entry.heartLevel,
        prerequisiteQuest: entries[index - 1].questId,
        questId: entry.questId,
      };
    });
  }

  return heart;
};

const extractRegistryOrder = (
  questGroups: Record<string, unknown> | undefined,
  registryKey: string,
): QuestId[] => {
  const order = optionalField(tableAt(questGroups, registryKey), "order", expectStringArray);
  return (order ?? []).map((id) => toQuestId(id));
};

const storyQuestsFromTrigger = (
  entry: Record<string, unknown>,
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
  triggeredQuestIds: string[],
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
  }: {
    cutscenes: Record<string, unknown> | undefined;
    letters: Record<string, unknown> | undefined;
  },
  story: QuestChainData["story"],
): void => {
  for (const source of [letters, cutscenes].filter((table) => table !== undefined)) {
    const addPrerequisites = (entry: Record<string, unknown>): void => {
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
  const addPrerequisiteOverride = (questId: string, prerequisites: QuestId[]): void => {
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
  questGroups: Record<string, unknown> | undefined,
  letters: Record<string, unknown> | undefined,
  cutscenes: Record<string, unknown> | undefined,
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
