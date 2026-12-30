import { SvelteSet } from "svelte/reactivity";

import { trackerData } from "#lib/data/index.js";
import { createDefaultProgress } from "#lib/engine/progress-fields.js";
import type { SaveImportMetadata } from "#lib/types/save-identity.js";
import type { ProgressState } from "#lib/types/user-progress.js";
import type { Mutable } from "#lib/utils/mutable.js";
import { recordKeys } from "#lib/utils/record.js";

import type { SerializedPreferences } from "./progress-repository/contract.js";
import { createDefaultPreferences } from "./progress-repository/preferences.js";
import type { LoadedProgress, WorldState } from "./progress-storage/loaded-progress.js";
import {
  createDefaultWorldState,
  emptyProgressHistory,
  emptyRetainedProgress,
} from "./progress-storage/loaded-progress.js";

interface UserState extends SerializedPreferences {
  readonly lastImport: null | SaveImportMetadata;
  readonly progress: ProgressState;
  readonly worldState: WorldState;
}

const ANIMAL_IDS = recordKeys(trackerData.animals);

const emptyProgress = (): Mutable<Omit<LoadedProgress, "local">> => ({
  history: emptyProgressHistory(),
  lastImport: null,
  progress: createDefaultProgress(SvelteSet, ANIMAL_IDS),
  retained: emptyRetainedProgress(),
  worldState: createDefaultWorldState(),
});

const createDefaultState = (): Mutable<UserState> => ({
  ...createDefaultPreferences(),
  lastImport: null,
  progress: createDefaultProgress(SvelteSet, ANIMAL_IDS),
  worldState: createDefaultWorldState(),
});

export { createDefaultState, emptyProgress };
export type { UserState };
