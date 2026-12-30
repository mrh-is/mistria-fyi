import type { Mutable } from "#lib/utils/mutable.js";
import { isRecord } from "#lib/utils/record.js";

import { expectNumber, expectRecord, expectString, tableAt, tablesIn } from "../data-shapes.js";
import { toQuestId } from "../ids.js";
import type { ParsedGameData } from "../parse/parse-fiddle.js";
import { sourceFileFor } from "../parse/parse-fiddle.js";
import type { CutsceneQuestMap } from "./cutscene-quest-entry.js";

const mergeSealCutsceneQuests = (fiddle: ParsedGameData, map: Mutable<CutsceneQuestMap>): void => {
  for (const [cutsceneId, entry] of Object.entries(extractSealCutsceneQuests(fiddle))) {
    if (!(cutsceneId in map)) {
      map[cutsceneId] = entry;
    }
  }
};

const assertFinalSealStage = (
  {
    sealId,
    questId,
    stage,
    sourcePath,
  }: Readonly<{ questId: string; sealId: string; sourcePath: string; stage: number }>,
  stageCounts: ReadonlyMap<string, number>,
): void => {
  const stageCount = stageCounts.get(questId);
  if (stageCount === undefined) {
    throw new Error(`Unknown quest ${questId} for seals.${sealId} in ${sourcePath}`);
  }
  if (stage !== stageCount - 1) {
    throw new Error(
      `Expected seals.${sealId}.stage in ${sourcePath} to be ${questId}'s final stage ${stageCount - 1}, got ${stage}`,
    );
  }
};

const readSealCutscene = (
  seal: Readonly<Record<string, unknown>>,
  { sealId, sourcePath }: Readonly<{ sealId: string; sourcePath: string }>,
  stageCounts: ReadonlyMap<string, number>,
) => {
  const cutsceneId = expectString(seal.cutscene, {
    fieldPath: `seals.${sealId}.cutscene`,
    sourcePath,
  });
  const questId = expectString(seal.quest, { fieldPath: `seals.${sealId}.quest`, sourcePath });
  const stage = expectNumber(seal.stage, { fieldPath: `seals.${sealId}.stage`, sourcePath });
  assertFinalSealStage({ questId, sealId, sourcePath, stage }, stageCounts);
  return { cutsceneId, questId };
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
  const map: Mutable<CutsceneQuestMap> = {};
  const mapSealCutscene = (sealId: string, raw: unknown): void => {
    const seal = expectRecord(raw, { fieldPath: `seals.${sealId}`, sourcePath });
    if (seal.cutscene === undefined) {
      return;
    }
    const { cutsceneId, questId } = readSealCutscene(seal, { sealId, sourcePath }, stageCounts);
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

export { extractSealCutsceneQuests, mergeSealCutsceneQuests };
