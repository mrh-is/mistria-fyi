import type { ProgressHistory } from "#lib/engine/provenance.js";
import type { DeviceLocalState, SyncApplyOutcome, SyncApplyRequest } from "#lib/sync/lane-state.js";
import type { ProgressState } from "#lib/types/user-progress.js";
import type { Mutable } from "#lib/utils/mutable.js";

import type { ManualImport, ManualImportOutcome } from "../progress-import-write.js";
import type { LoadedProgress } from "../progress-storage/loaded-progress.js";
import type { StagedLaneStart } from "../progress-writer.js";

/**
 * Why changes aren't being saved: browser storage refused the read at load (`load-blocked`, so no
 * saved progress is showing) or a later read or write (`unavailable`), the stored progress couldn't
 * be read and was quarantined, or a newer build wrote it and this one mustn't overwrite it.
 */
type PersistenceFailureKind = "load-blocked" | "newer-data" | "unavailable" | "unreadable";

interface SerializedPreferences {
  readonly everythingGrouping: "category" | "source";
  readonly showSpoilers: boolean;
}

interface PersistenceStatus {
  readonly failureGeneration: number;
  readonly failureKind: PersistenceFailureKind;
  readonly preferencesReady: boolean;
  readonly ready: boolean;
  readonly unreadableData: null | string;
}

interface ProgressRepositoryEnvironment {
  readonly events?: Partial<Pick<Window, "addEventListener" | "removeEventListener">>;
  readonly locks?: () => ProgressLocks | undefined;
  readonly ownsStorage: (storage: Storage) => boolean;
  readonly read: (
    key: string,
  ) => { readonly ok: false } | { readonly ok: true; readonly value: null | string };
  readonly write: (key: string, value: string) => boolean;
}

interface ProgressLocks {
  readonly request: (name: string, task: () => void) => Promise<unknown>;
}

/** The shell supplies live values; the repository never holds a rune or reaches for window. */
interface LiveProgress {
  readonly emptyProgress: () => Mutable<Omit<LoadedProgress, "local">>;
  readonly historySnapshot: () => Mutable<ProgressHistory>;
  local: DeviceLocalState;
  preferences: SerializedPreferences;
  readonly snapshot: () => Omit<LoadedProgress, "local">;
}

/** How a write treats a value another tab stored since this one last read it. */
type WriteIntent =
  | {
      readonly chooseManual?: boolean;
      /** Removes the receipt from whichever `local` section the write keeps. */
      readonly dropReceipt: boolean;
      /** Serialized at confirmation, so later storage events cannot change the requested write. */
      readonly json: string;
      readonly keepLocal: boolean;
      readonly kind: "replace";
      readonly progress: ProgressState;
      readonly sequence: number;
    }
  | { readonly generation: number; readonly kind: "auto-save" }
  | {
      readonly kind: "local";
      /**
       * The next `local` section, given the one stored now, or `undefined` when the stored one
       * isn't what the change expected (another tab changed the lane or code), so nothing is written.
       */
      readonly update: (stored: DeviceLocalState) => DeviceLocalState | undefined;
    }
  | {
      readonly kind: "sync";
      readonly request: SyncApplyRequest;
      /** Reports what the write did; left unset, the store was blocked before it could look. */
      readonly settle: (outcome: SyncApplyOutcome) => void;
    }
  | (ManualImport & {
      readonly kind: "merge";
      readonly progress: ProgressState;
      readonly sequence: number;
      readonly settle: (outcome: ManualImportOutcome) => void;
    })
  | (StagedLaneStart & {
      /** Built aside from live state, which takes it only once it's stored (see `startSyncLane`). */
      readonly guard: () => boolean;
      readonly kind: "staged";
    });

interface ReplaceOptions {
  readonly chooseManual?: boolean;
  readonly dropReceipt?: boolean;
  readonly keepLocal?: boolean;
}

interface ProgressRepository {
  readonly clockBase: null | string;
  readonly dismissWarning: () => void;
  readonly dispose: () => void;
  readonly enableAfterReplace: () => void;
  readonly merge: (
    imported: Partial<ProgressState>,
    options?: ManualImport["options"],
  ) => Promise<ManualImportOutcome>;
  readonly newerDataBlocked: boolean;
  readonly onExternalChange: (
    listener: (loaded: Mutable<Omit<LoadedProgress, "local">>) => void,
  ) => () => void;
  readonly read: () => void;
  readonly readStored: () => null | string;
  readonly replace: (options?: ReplaceOptions) => void;
  readonly savePreferences: () => void;
  readonly schedule: (json: string) => void;
  readonly serialize: () => string;
  readonly status: () => PersistenceStatus;
  readonly write: (intent: Extract<WriteIntent, { kind: "staged" | "sync" }>) => Promise<boolean>;
  readonly writeLocal: (
    update: (stored: DeviceLocalState) => DeviceLocalState | undefined,
  ) => Promise<boolean>;
}

export type {
  LiveProgress,
  PersistenceFailureKind,
  PersistenceStatus,
  ProgressLocks,
  ProgressRepository,
  ProgressRepositoryEnvironment,
  ReplaceOptions,
  SerializedPreferences,
  WriteIntent,
};
