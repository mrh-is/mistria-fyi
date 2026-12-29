import type { QuestId, VillagerId } from "#lib/types/tracker-data.js";
import type { Mutable } from "#lib/utils/mutable.js";
import { isRecord } from "#lib/utils/record.js";

import { childTables, tableAt } from "../data-shapes.js";
import { appendToMultimap } from "../extractor-helpers.js";
import { toQuestId, toVillagerId } from "../ids.js";

interface HeartChainEntry {
  readonly heartLevel: number;
  readonly questId: QuestId;
  readonly villagerId: VillagerId;
}

const addHeartChainQuest = (
  questId: string,
  requirements: Readonly<Record<string, unknown>>,
  entriesByVillager: Mutable<Map<VillagerId, HeartChainEntry[]>>,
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
  letters: Readonly<Record<string, unknown>> | undefined,
  entriesByVillager: Mutable<Map<VillagerId, HeartChainEntry[]>>,
): void => {
  if (letters) {
    const addLetterQuest = (letterId: string, letter: Readonly<Record<string, unknown>>): void => {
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
  questGroups: Readonly<Record<string, unknown>> | undefined,
  entriesByVillager: Mutable<Map<VillagerId, HeartChainEntry[]>>,
): void => {
  const requestBoard = tableAt(questGroups, "request_board");
  if (requestBoard) {
    const addRequestQuest = (questId: string, entry: Readonly<Record<string, unknown>>): void => {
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

const uniqueHeartQuests = (rawEntries: readonly HeartChainEntry[]): HeartChainEntry[] => {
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
  letters: Readonly<Record<string, unknown>> | undefined,
  questGroups: Readonly<Record<string, unknown>> | undefined,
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

export { extractHeartChain };
