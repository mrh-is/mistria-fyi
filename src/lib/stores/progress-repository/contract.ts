import type { ProgressHistory } from "#lib/engine/provenance.js";
import type { DeviceLocalState, SyncApplyOutcome, SyncApplyRequest } from "#lib/sync/lane-state.js";
import type { ProgressState } from "#lib/types/user-progress.js";
import type { DeepReadonly } from "#lib/utils/deep-readonly.js";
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
  everythingGrouping: "category" | "source";
  showSpoilers: boolean;
}

interface PersistenceStatus {
  failureGeneration: number;
  failureKind: PersistenceFailureKind;
  preferencesReady: boolean;
  ready: boolean;
  unreadableData: null | string;
}

interface ProgressRepositoryEnvironment {
  events?: Partial<Pick<Window, "addEventListener" | "removeEventListener">>;
  locks?: () => ProgressLocks | undefined;
  ownsStorage: (storage: Storage) => boolean;
  read: (key: string) => { ok: false } | { ok: true; value: null | string };
  write: (key: string, value: string) => boolean;
}

interface ProgressLocks {
  request: (name: string, task: () => void) => Promise<unknown>;
}

/** The shell supplies live values; the repository never holds a rune or reaches for window. */
interface LiveProgress {
  emptyProgress: () => Omit<LoadedProgress, "local">;
  historySnapshot: () => Mutable<ProgressHistory>;
  local: DeviceLocalState;
  preferences: SerializedPreferences;
  snapshot: () => Omit<LoadedProgress, "local">;
}

/** How a write treats a value another tab stored since this one last read it. */
type WriteIntent =
  | {
      chooseManual?: boolean;
      /** Removes the receipt from whichever `local` section the write keeps. */
      dropReceipt: boolean;
      /** Serialized at confirmation, so later storage events cannot change the requested write. */
      json: string;
      keepLocal: boolean;
      kind: "replace";
      progress: ProgressState;
      sequence: number;
    }
  | { generation: number; kind: "auto-save" }
  | {
      kind: "local";
      /**
       * The next `local` section, given the one stored now, or `undefined` when the stored one
       * isn't what the change expected (another tab changed the lane or code), so nothing is written.
       */
      update: (stored: DeepReadonly<DeviceLocalState>) => DeviceLocalState | undefined;
    }
  | {
      kind: "sync";
      request: SyncApplyRequest;
      /** Reports what the write did; left unset, the store was blocked before it could look. */
      settle: (outcome: SyncApplyOutcome) => void;
    }
  | (ManualImport & {
      kind: "merge";
      progress: ProgressState;
      sequence: number;
      settle: (outcome: ManualImportOutcome) => void;
    })
  | (StagedLaneStart & {
      /** Built aside from live state, which takes it only once it's stored (see `startSyncLane`). */
      guard: () => boolean;
      kind: "staged";
    });

interface ReplaceOptions {
  chooseManual?: boolean;
  dropReceipt?: boolean;
  keepLocal?: boolean;
}

interface ProgressRepository {
  readonly clockBase: null | string;
  dismissWarning: () => void;
  dispose: () => void;
  enableAfterReplace: () => void;
  merge: (
    imported: Partial<ProgressState>,
    options?: ManualImport["options"],
  ) => Promise<ManualImportOutcome>;
  readonly newerDataBlocked: boolean;
  onExternalChange: (listener: (loaded: Omit<LoadedProgress, "local">) => void) => () => void;
  read: () => void;
  readStored: () => null | string;
  replace: (options?: ReplaceOptions) => void;
  savePreferences: () => void;
  schedule: (json: string) => void;
  serialize: () => string;
  status: () => PersistenceStatus;
  write: (intent: Extract<WriteIntent, { kind: "staged" | "sync" }>) => Promise<boolean>;
  writeLocal: (
    update: (stored: DeepReadonly<DeviceLocalState>) => DeviceLocalState | undefined,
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
