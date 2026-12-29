import type { QuestId } from "#lib/types/tracker-data.js";
import { isRecord } from "#lib/utils/record.js";

import {
  childTables,
  expectNumber,
  expectRecord,
  expectString,
  expectStringArray,
  tableAt,
  tablesIn,
} from "../data-shapes.js";
import { toQuestId } from "../ids.js";
import { CUTSCENE_QUESTS } from "../overrides/game-facts.js";
import { getCutsceneRecords, sourceFileFor } from "../parse/parse-fiddle.js";
import type { ParsedGameData } from "../parse/parse-fiddle.js";

interface CutsceneQuestEntry {
  phase: "available" | "completed";
  questId: QuestId;
}

type CutsceneQuestMap = Record<string, CutsceneQuestEntry>;

const buildCutsceneQuestMap = (fiddle: ParsedGameData): CutsceneQuestMap => {
  const map: CutsceneQuestMap = {};

  // Collect all known quest IDs (skip "default" placeholder entries)
  const allQuestIds = new Set<string>();
  const questGroups = tableAt(fiddle, "quests");
  if (questGroups) {
    for (const group of Object.values(questGroups)) {
      if (typeof group === "object" && group !== null) {
        for (const questId of Object.keys(group)) {
          if (questId !== "default") {
            allQuestIds.add(questId);
          }
        }
      }
    }
  }

  // Source 1: Explicit quest_to_start / quest_to_progress on cutscene entries
  const cutscenes = getCutsceneRecords(fiddle);

  const realCutscenes = childTables(cutscenes).filter(([cutsceneId]) => cutsceneId !== "default");
  for (const [cutsceneId, cutscene] of realCutscenes) {
    const questToStart = questToStartId(fiddle, cutsceneId, cutscene.quest_to_start);
    if (questToStart !== undefined) {
      map[cutsceneId] = { phase: "available", questId: questToStart };
    }
    if (cutscene.quest_to_progress !== undefined) {
      map[cutsceneId] = {
        phase: "completed",
        questId: toQuestId(
          expectString(cutscene.quest_to_progress, {
            entityId: cutsceneId,
            fieldPath: "quest_to_progress",
            sourcePath: sourceFileFor(fiddle, "cutscenes"),
          }),
        ),
      };
    }
  }

  // Source 2: Quest stage queries[].cutscene references
  if (questGroups) {
    for (const group of tablesIn(Object.values(questGroups))) {
      const mapQuestCutscenes = (questId: string, quest: unknown): void => {
        if (questId === "default" || !isRecord(quest)) {
          return;
        }
        const { stages } = quest;
        for (const stage of tablesIn(stages)) {
          const { queries } = stage;
          for (const query of tablesIn(queries)) {
            const cutsceneRef = query.cutscene;
            if (typeof cutsceneRef === "string" && !(cutsceneRef in map)) {
              map[cutsceneRef] = {
                phase: "available",
                questId: toQuestId(questId),
              };
            }
          }
        }
      };
      // Registry groups also hold an `order` array, which is no quest.
      for (const [questId, quest] of Object.entries(group)) {
        mapQuestCutscenes(questId, quest);
      }
    }
  }

  // Source 3: seals.toml pairs each seal-breaking cutscene with the quest it completes
  for (const [cutsceneId, entry] of Object.entries(extractSealCutsceneQuests(fiddle))) {
    if (!(cutsceneId in map)) {
      map[cutsceneId] = entry;
    }
  }

  const mapPartCutscene = (cutsceneId: string): void => {
    if (cutsceneId === "default" || cutsceneId in map) {
      return;
    }
    const ptMatch = /^(?<base>.+)_pt_(?<part>\d+)$/u.exec(cutsceneId);
    if (!ptMatch) {
      return;
    }
    const [, baseId] = ptMatch;
    const partNumber = Math.trunc(Number(ptMatch[2]));
    if (allQuestIds.has(baseId)) {
      map[cutsceneId] = {
        phase: partNumber >= 2 ? "completed" : "available",
        questId: toQuestId(baseId),
      };
    }
  };
  // Source 4: Naming convention — strip _pt_N suffix, match against quest IDs
  for (const cutsceneId of Object.keys(cutscenes)) {
    mapPartCutscene(cutsceneId);
  }

  // Source 5: Setup cutscenes. When a quest-starting scene's only requirement is having seen
  // another scene, that setup scene marks the quest as about to become available, e.g.
  // find_the_weathervane_setup repairs the Horse Statue just before "Find the Weathervane" starts.
  // A follow-up with other gates (a day, a season) is skipped: seeing the setup scene wouldn't
  // imply the quest. Native links from sources 1–4 win; a reviewed entry or two quests claiming
  // one setup scene throw, so a game update can't silently remap either.
  const setupQuests = new Map<string, QuestId>();
  const mapSetupCutscene = (cutsceneId: string, cutscene: Record<string, unknown>): void => {
    if (cutsceneId === "default") {
      return;
    }
    if (typeof cutscene.quest_to_start !== "string") {
      return;
    }
    const requirements = tableAt(cutscene, "requirements");
    const setupId = requirements?.seen_cutscene;
    if (typeof setupId !== "string" || Object.keys(requirements ?? {}).length !== 1) {
      return;
    }
    if (setupId in map && !setupQuests.has(setupId)) {
      return;
    }

    const questId = toQuestId(cutscene.quest_to_start);
    if (Object.hasOwn(CUTSCENE_QUESTS, setupId)) {
      throw new Error(
        `Setup cutscene "${setupId}" starts "${questId}" but has a reviewed CUTSCENE_QUEST_ENTRIES mapping; reconcile them`,
      );
    }
    const claimed = setupQuests.get(setupId);
    if (claimed !== undefined && claimed !== questId) {
      throw new Error(
        `Setup cutscene "${setupId}" gates both "${claimed}" and "${questId}"; add a reviewed CUTSCENE_QUEST_ENTRIES mapping`,
      );
    }
    setupQuests.set(setupId, questId);
    map[setupId] = { phase: "available", questId };
  };
  for (const [cutsceneId, cutscene] of childTables(cutscenes)) {
    mapSetupCutscene(cutsceneId, cutscene);
  }

  // Explicit overrides for cutscenes that cannot be derived from quest data
  if (!("destroy_vines_eastern_road" in map)) {
    map.destroy_vines_eastern_road = CUTSCENE_QUESTS.destroy_vines_eastern_road;
  }

  console.log(`  Cutscene-quest map: ${Object.keys(map).length} cutscenes mapped`);
  return map;
};

/**
 * A cutscene that starts several quests starts them together, so seeing it is equivalent to the
 * first one becoming available.
 */
const questToStartId = (
  fiddle: ParsedGameData,
  cutsceneId: string,
  value: unknown,
): QuestId | undefined => {
  if (value === undefined) {
    return undefined;
  }
  const context = {
    entityId: cutsceneId,
    fieldPath: "quest_to_start",
    sourcePath: sourceFileFor(fiddle, "cutscenes"),
  };
  if (!Array.isArray(value)) {
    return toQuestId(expectString(value, context));
  }
  const first = expectStringArray(value, context).at(0);
  if (first === undefined) {
    throw new Error(`Expected at least one quest for ${cutsceneId}.quest_to_start`);
  }
  return toQuestId(first);
};

/**
 * Maps each `seals.toml` cutscene to its seal's quest. The seal tablet advances its quest once after
 * the scene, so the scene completes the quest only when the seal names its final stage; anything
 * else throws. Seals without a cutscene (the priestess quarters) are skipped.
 */
const extractSealCutsceneQuests = (fiddle: ParsedGameData): CutsceneQuestMap => {
  if (fiddle.seals === undefined) {
    return {};
  }
  const sourcePath = sourceFileFor(fiddle, "seals");
  const stageCounts = questStageCounts(fiddle);
  const map: CutsceneQuestMap = {};
  const mapSealCutscene = (sealId: string, raw: unknown): void => {
    const seal = expectRecord(raw, { fieldPath: `seals.${sealId}`, sourcePath });
    if (seal.cutscene === undefined) {
      return;
    }
    const cutsceneId = expectString(seal.cutscene, {
      fieldPath: `seals.${sealId}.cutscene`,
      sourcePath,
    });
    const questId = expectString(seal.quest, { fieldPath: `seals.${sealId}.quest`, sourcePath });
    const stage = expectNumber(seal.stage, { fieldPath: `seals.${sealId}.stage`, sourcePath });
    const stageCount = stageCounts.get(questId);
    if (stageCount === undefined) {
      throw new Error(`Unknown quest ${questId} for seals.${sealId} in ${sourcePath}`);
    }
    if (stage !== stageCount - 1) {
      throw new Error(
        `Expected seals.${sealId}.stage in ${sourcePath} to be ${questId}'s final stage ${stageCount - 1}, got ${stage}`,
      );
    }
    if (cutsceneId in map) {
      throw new Error(`Duplicate seal cutscene ${cutsceneId} in ${sourcePath}`);
    }
    map[cutsceneId] = { phase: "completed", questId: toQuestId(questId) };
  };
  for (const [sealId, raw] of Object.entries(
    expectRecord(fiddle.seals, { fieldPath: "seals", sourcePath }),
  )) {
    mapSealCutscene(sealId, raw);
  }
  return map;
};

/** Counts each quest's stages, keyed by quest ID; quests without a stage list are omitted. */
const questStageCounts = (fiddle: ParsedGameData): Map<string, number> => {
  const counts = new Map<string, number>();
  const groups = tableAt(fiddle, "quests");
  for (const group of tablesIn(Object.values(groups ?? {}))) {
    const countStages = (questId: string, quest: unknown): void => {
      if (questId === "default" || !isRecord(quest)) {
        return;
      }
      const { stages } = quest;
      if (Array.isArray(stages)) {
        counts.set(questId, stages.length);
      }
    };
    // Registry groups also hold an `order` array, which is no quest.
    for (const [questId, quest] of Object.entries(group)) {
      countStages(questId, quest);
    }
  }
  return counts;
};

export { buildCutsceneQuestMap, extractSealCutsceneQuests };
export type { CutsceneQuestEntry, CutsceneQuestMap };
