import type { ProgressListField } from "#lib/engine/progress-fields.js";
import type { ProgressHistory } from "#lib/engine/provenance.js";
import type { WorldDay } from "#lib/engine/world-state.js";
import type { DeviceLocalState } from "#lib/sync/lane-state.js";
import type { SaveImportMetadata } from "#lib/types/save-identity.js";
import type { VillagerRelationship } from "#lib/types/tracker-data.js";
import type { ProgressState, QuestState } from "#lib/types/user-progress.js";
import type { Mutable, Stateful } from "#lib/utils/mutable.js";

type WorldState = WorldDay;

const createDefaultWorldState = (): WorldState => ({ season: "spring", weather: "calm" });

/**
 * Stored entries whose IDs this build's tracker data doesn't know. They stay out of
 * `ProgressState`, so counts & completion ignore them, and are written back unchanged.
 */
interface RetainedProgress {
  readonly animalCosmetics: Readonly<Record<string, readonly string[]>>;
  readonly animals: Readonly<Record<string, readonly string[]>>;
  readonly heartLevels: Readonly<Record<string, number>>;
  readonly lists: Readonly<Partial<Record<ProgressListField, readonly string[]>>>;
  readonly questStates: Readonly<Record<string, QuestState>>;
  readonly skillLevels: Readonly<Record<string, number>>;
  readonly villagerRelationships: Readonly<Record<string, VillagerRelationship>>;
}

const emptyProgressHistory = (): Mutable<ProgressHistory> => ({ provenance: {}, resolutions: {} });

interface LoadedProgress {
  readonly history: ProgressHistory;
  readonly lastImport: null | SaveImportMetadata;
  /** This device's own section; always empty from a backup. */
  readonly local: DeviceLocalState;
  readonly progress: ProgressState;
  readonly retained: RetainedProgress;
  readonly worldState: WorldState;
}

/**
 * Progress that becomes the live state, which edits it, & the device section that comes with it. The
 * section is only ever replaced whole.
 */
type AdoptedProgress = Mutable<Omit<LoadedProgress, "local">> &
  Stateful<Pick<LoadedProgress, "local">>;

const emptyRetainedProgress = (): Mutable<RetainedProgress> => ({
  animalCosmetics: {},
  animals: {},
  heartLevels: {},
  lists: {},
  questStates: {},
  skillLevels: {},
  villagerRelationships: {},
});

export { createDefaultWorldState, emptyProgressHistory, emptyRetainedProgress };
export type { AdoptedProgress, LoadedProgress, RetainedProgress, WorldState };
