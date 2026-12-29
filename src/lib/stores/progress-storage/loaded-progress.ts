import type { ProgressListField } from "#lib/engine/progress-fields.js";
import type { ProgressHistory } from "#lib/engine/provenance.js";
import type { WorldDay } from "#lib/engine/world-state.js";
import type { DeviceLocalState } from "#lib/sync/lane-state.js";
import type { SaveImportMetadata } from "#lib/types/save-identity.js";
import type { VillagerRelationship } from "#lib/types/tracker-data.js";
import type { ProgressState, QuestState } from "#lib/types/user-progress.js";
import type { Mutable } from "#lib/utils/mutable.js";

type WorldState = WorldDay;

const createDefaultWorldState = (): WorldState => ({ season: "spring", weather: "calm" });

/**
 * Stored entries whose IDs this build's tracker data doesn't know. They stay out of
 * `ProgressState`, so counts & completion ignore them, and are written back unchanged.
 */
interface RetainedProgress {
  animalCosmetics: Record<string, string[]>;
  animals: Record<string, string[]>;
  heartLevels: Record<string, number>;
  lists: Partial<Record<ProgressListField, string[]>>;
  questStates: Record<string, QuestState>;
  skillLevels: Record<string, number>;
  villagerRelationships: Record<string, VillagerRelationship>;
}

const emptyProgressHistory = (): Mutable<ProgressHistory> => ({ provenance: {}, resolutions: {} });

interface LoadedProgress {
  history: Mutable<ProgressHistory>;
  lastImport: null | SaveImportMetadata;
  /** This device's own section; always empty from a backup. */
  local: DeviceLocalState;
  progress: Mutable<ProgressState>;
  retained: RetainedProgress;
  worldState: WorldState;
}

const emptyRetainedProgress = (): RetainedProgress => ({
  animalCosmetics: {},
  animals: {},
  heartLevels: {},
  lists: {},
  questStates: {},
  skillLevels: {},
  villagerRelationships: {},
});

export { createDefaultWorldState, emptyProgressHistory, emptyRetainedProgress };
export type { LoadedProgress, RetainedProgress, WorldState };
