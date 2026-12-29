import type { QuestId } from "#lib/types/tracker-data.js";

interface CutsceneQuestEntry {
  readonly phase: "available" | "completed";
  readonly questId: QuestId;
}

type CutsceneQuestMap = Readonly<Record<string, CutsceneQuestEntry>>;

export type { CutsceneQuestEntry, CutsceneQuestMap };
