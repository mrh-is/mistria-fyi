import type { QuestId } from "#lib/types/tracker-data.js";

interface CutsceneQuestEntry {
  phase: "available" | "completed";
  questId: QuestId;
}

type CutsceneQuestMap = Record<string, CutsceneQuestEntry>;

export type { CutsceneQuestEntry, CutsceneQuestMap };
