import type { QuestId } from "#lib/types/tracker-data.js";
import type { Mutable } from "#lib/utils/mutable.js";
import { isRecord } from "#lib/utils/record.js";

import { childTables, expectString, expectStringArray, tableAt, tablesIn } from "../data-shapes.js";
import { toQuestId } from "../ids.js";
import { CUTSCENE_QUESTS } from "../overrides/game-facts.js";
import type { ParsedGameData } from "../parse/parse-fiddle.js";
import { getCutsceneRecords, sourceFileFor } from "../parse/parse-fiddle.js";
import type { CutsceneQuestMap } from "./cutscene-quest-entry.js";
import { mergeSealCutsceneQuests } from "./seal-cutscene-quests.js";

const collectQuestIds = (questGroups: ReturnType<typeof tableAt>): Set<string> => {
  // Collect all known quest IDs (skip "default" placeholder entries)
  const allQuestIds = new Set<string>();
  if (questGroups) {
    for (const group of Object.values(questGroups)) {
      if (typeof group === "object" && group !== null) {
        for (const questId of Object.keys(group)) {
          allQuestIds.add(questId);
        }
      }
    }
  }

  allQuestIds.delete("default");
  return allQuestIds;
};

const mapCutsceneProgress = (
  fiddle: ParsedGameData,
  {
    cutsceneId,
    cutscene,
  }: Readonly<{ cutscene: Readonly<Record<string, unknown>>; cutsceneId: string }>,
  map: Mutable<CutsceneQuestMap>,
): void => {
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
};

const mapExplicitCutsceneQuests = (
  fiddle: ParsedGameData,
  cutscenes: ReturnType<typeof getCutsceneRecords>,
  map: Mutable<CutsceneQuestMap>,
): void => {
  const realCutscenes = childTables(cutscenes).filter(([cutsceneId]) => cutsceneId !== "default");
  for (const [cutsceneId, cutscene] of realCutscenes) {
    const questToStart = questToStartId(fiddle, cutsceneId, cutscene.quest_to_start);
    if (questToStart !== undefined) {
      map[cutsceneId] = { phase: "available", questId: questToStart };
    }
    mapCutsceneProgress(fiddle, { cutscene, cutsceneId }, map);
  }
};

const mapStageQueries = (
  quest: Readonly<Record<string, unknown>>,
  questId: string,
  map: Mutable<CutsceneQuestMap>,
): void => {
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

const mapQuestStageCutscenes = (
  questGroups: ReturnType<typeof tableAt>,
  map: Mutable<CutsceneQuestMap>,
): void => {
  if (questGroups) {
    for (const group of tablesIn(Object.values(questGroups))) {
      const mapQuestCutscenes = (questId: string, quest: unknown): void => {
        if (questId === "default" || !isRecord(quest)) {
          return;
        }
        mapStageQueries(quest, questId, map);
      };
      // Registry groups also hold an `order` array, which is no quest.
      for (const [questId, quest] of Object.entries(group)) {
        mapQuestCutscenes(questId, quest);
      }
    }
  }
};

const mapNumberedParts = (
  cutscenes: ReturnType<typeof getCutsceneRecords>,
  allQuestIds: ReadonlySet<string>,
  map: Mutable<CutsceneQuestMap>,
): void => {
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
};

const claimSetupQuest = (
  setupId: string,
  questId: QuestId,
  {
    setupQuests,
    map,
  }: Readonly<{ map: Mutable<CutsceneQuestMap>; setupQuests: Mutable<Map<string, QuestId>> }>,
): void => {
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

const mapSetupCutscenes = (
  cutscenes: ReturnType<typeof getCutsceneRecords>,
  map: Mutable<CutsceneQuestMap>,
): void => {
  const setupQuests = new Map<string, QuestId>();
  const mapSetupCutscene = (
    cutsceneId: string,
    cutscene: Readonly<Record<string, unknown>>,
  ): void => {
    if (cutsceneId === "default" || typeof cutscene.quest_to_start !== "string") {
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

    claimSetupQuest(setupId, toQuestId(cutscene.quest_to_start), { map, setupQuests });
  };
  for (const [cutsceneId, cutscene] of childTables(cutscenes)) {
    mapSetupCutscene(cutsceneId, cutscene);
  }
};

const finalizeCutsceneMap = (
  cutscenes: ReturnType<typeof getCutsceneRecords>,
  map: Mutable<CutsceneQuestMap>,
): CutsceneQuestMap => {
  // Source 5: Setup cutscenes. When a quest-starting scene's only requirement is having seen
  // another scene, that setup scene marks the quest as about to become available, e.g.
  // find_the_weathervane_setup repairs the Horse Statue just before "Find the Weathervane" starts.
  // A follow-up with other gates (a day, a season) is skipped: seeing the setup scene wouldn't
  // imply the quest. Native links from sources 1–4 win; a reviewed entry or two quests claiming
  // one setup scene throw, so a game update can't silently remap either.
  mapSetupCutscenes(cutscenes, map);
  // Explicit overrides for cutscenes that cannot be derived from quest data
  if (!("destroy_vines_eastern_road" in map)) {
    map.destroy_vines_eastern_road = CUTSCENE_QUESTS.destroy_vines_eastern_road;
  }

  console.log(`  Cutscene-quest map: ${Object.keys(map).length} cutscenes mapped`);
  return map;
};

const mapNativeQuestCutscenes = (
  fiddle: ParsedGameData,
  {
    questGroups,
    cutscenes,
  }: Readonly<{
    cutscenes: ReturnType<typeof getCutsceneRecords>;
    questGroups: ReturnType<typeof tableAt>;
  }>,
  map: Mutable<CutsceneQuestMap>,
): void => {
  // Source 1: Explicit quest_to_start / quest_to_progress on cutscene entries

  mapExplicitCutsceneQuests(fiddle, cutscenes, map);

  // Source 2: Quest stage queries[].cutscene references
  mapQuestStageCutscenes(questGroups, map);
};

const buildCutsceneQuestMap = (fiddle: ParsedGameData): CutsceneQuestMap => {
  const map: Mutable<CutsceneQuestMap> = {};

  const questGroups = tableAt(fiddle, "quests");
  const allQuestIds = collectQuestIds(questGroups);
  const cutscenes = getCutsceneRecords(fiddle);
  mapNativeQuestCutscenes(fiddle, { cutscenes, questGroups }, map);

  // Source 3: seals.toml pairs each seal-breaking cutscene with the quest it completes
  mergeSealCutsceneQuests(fiddle, map);

  mapNumberedParts(cutscenes, allQuestIds, map);

  return finalizeCutsceneMap(cutscenes, map);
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

export { buildCutsceneQuestMap };
