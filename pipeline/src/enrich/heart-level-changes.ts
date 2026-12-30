import type { QuestId, VillagerId } from "#lib/types/tracker-data.js";
import type { DeepReadonly } from "#lib/utils/deep-readonly.js";
import type { Mutable } from "#lib/utils/mutable.js";
import { lookup } from "#lib/utils/record.js";

import { tableEntries, tablesIn } from "../data-shapes.js";
import type { CutsceneQuestMap } from "../extract/cutscene-quest-entry.js";
import { toVillagerId } from "../ids.js";
import type { ParsedGameData } from "../parse/parse-fiddle.js";
import { getCutsceneRecords } from "../parse/parse-fiddle.js";

const readHeartBumps = (changes: readonly unknown[]) => {
  const bumps: { level: number; villagerId: VillagerId }[] = [];
  const addBump = (change: Readonly<Record<string, unknown>>): void => {
    const villagerId = change.npc_id;
    const level = change.heart_level;
    if (typeof villagerId !== "string" || typeof level !== "number") {
      return;
    }
    bumps.push({ level, villagerId: toVillagerId(villagerId) });
  };
  for (const change of tablesIn(changes)) {
    addBump(change);
  }
  return bumps;
};

const appendHeartBumps = (
  questId: QuestId,
  bumps: DeepReadonly<ReturnType<typeof readHeartBumps>>,
  result: Mutable<Record<QuestId, DeepReadonly<ReturnType<typeof readHeartBumps>>>>,
): void => {
  const existing = result[questId] ?? [];
  result[questId] = [...existing, ...bumps];
};

/**
 * Walks `cutscenes.toml` entries for `heart_level_changes` fields, grouping the resulting villager
 * heart-level bumps by the quest that triggers the cutscene (via the cutscene-quest map,
 * passed in by the caller rather than rebuilt here).
 */
const extractHeartLevelChanges = (
  fiddle: ParsedGameData,
  cutsceneMap: CutsceneQuestMap,
): Record<QuestId, { level: number; villagerId: VillagerId }[]> => {
  const cutscenes = getCutsceneRecords(fiddle);
  const result: Record<QuestId, { level: number; villagerId: VillagerId }[]> = {};

  const addHeartBumps = (cutsceneId: string, cutscene: Readonly<Record<string, unknown>>): void => {
    const changes = cutscene.heart_level_changes;
    if (!Array.isArray(changes) || changes.length === 0) {
      return;
    }

    const entry = lookup(cutsceneMap, cutsceneId);
    if (!entry) {
      return;
    }

    const bumps = readHeartBumps(changes);
    if (bumps.length === 0) {
      return;
    }

    appendHeartBumps(entry.questId, bumps, result);
  };
  for (const [cutsceneId, cutscene] of tableEntries(cutscenes)) {
    addHeartBumps(cutsceneId, cutscene);
  }

  return result;
};

export { extractHeartLevelChanges };
