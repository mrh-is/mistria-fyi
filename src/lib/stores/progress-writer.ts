import { progressFacts } from "#lib/engine/provenance.js";
import { compareFarms } from "#lib/engine/save-identity.js";
import { applySyncBundle, receiptCovers } from "#lib/engine/sync-apply.js";
import type { SyncQuestion, SyncResult } from "#lib/engine/sync-apply/contract.js";
import { applySaveDay, rebaseWorldDay, withoutRecordedDay } from "#lib/engine/world-state.js";
import type { SaveDay } from "#lib/engine/world-state.js";
import { stampedLocal, startLaneLocal } from "#lib/sync/lane-operations.js";
import { withChosenLane } from "#lib/sync/lane-state.js";
import type {
  DeviceLocalState,
  SyncApplyOutcome,
  SyncApplyQuestion,
  SyncApplyRequest,
  SyncApplyStamp,
  SyncLane,
} from "#lib/sync/lane-state.js";
import type { FarmIdentity } from "#lib/types/save-identity.js";
import type { Mutable, Stateful } from "#lib/utils/mutable.js";

import { readProgressBlob } from "./progress-storage.js";
import type { ProgressReadResult } from "./progress-storage.js";
import {
  readFarmSwitchBackup,
  serializeFarmSwitch,
} from "./progress-storage/farm-switch-backup.js";
import { createDefaultWorldState } from "./progress-storage/loaded-progress.js";
import type {
  AdoptedProgress,
  LoadedProgress,
  RetainedProgress,
} from "./progress-storage/loaded-progress.js";
import { serializeStoredProgress } from "./progress-storage/serialize.js";
import type { ProgressSnapshot } from "./progress-storage/serialize.js";

type StoredWrite =
  | { readonly kind: "adopt"; readonly newer: boolean; readonly value: string }
  | { readonly kind: "preserve"; readonly read: ProgressReadResult; readonly value: string }
  | { readonly kind: "quarantine"; readonly value: string }
  | { readonly kind: "ready"; readonly read: ProgressReadResult | undefined }
  | { readonly kind: "sync-active" };

interface StoredWriteBaseline {
  readonly known: null | string;
  readonly liveLane: SyncLane | undefined;
}

/** Decides what must happen to the value re-read under the write lock before building a payload. */
const planStoredWrite = (
  mode: "auto-save" | "local" | "merge" | "replace" | "staged" | "sync",
  stored: null | string,
  { known, liveLane }: StoredWriteBaseline,
): StoredWrite => {
  const read = stored === null ? undefined : readProgressBlob(stored, "repair");
  if (mode === "merge" && (liveLane || (read?.kind === "ok" && read.loaded.local.syncLane))) {
    return { kind: "sync-active" };
  }
  if (stored === null || stored === known) {
    return { kind: "ready", read };
  }
  if (read?.kind === "newer" || mode === "auto-save") {
    return { kind: "adopt", newer: read?.kind === "newer", value: stored };
  }
  if (read?.kind === "unreadable") {
    return mode === "sync"
      ? { kind: "quarantine", value: stored }
      : { kind: "preserve", read, value: stored };
  }
  return { kind: "ready", read };
};

const withoutReceipt = ({ syncReceipt: _receipt, ...kept }: DeviceLocalState): DeviceLocalState =>
  kept;

const readCaptured = (json: string): AdoptedProgress => {
  const captured = readProgressBlob(json, "repair");
  if (captured.kind !== "ok") {
    throw new Error("Invalid captured progress write");
  }
  return captured.loaded;
};

/** Restarts the backup reminder's count from the facts this progress holds. */
const countBackedUpFacts = ({ local, progress }: LoadedProgress): DeviceLocalState =>
  local.reminders
    ? { ...local, reminders: { ...local.reminders, backupFacts: progressFacts(progress).size } }
    : local;

/** A replacement uses the captured progress and can keep the device data found under the lock. */
const planReplacement = (
  {
    chooseManual,
    dropReceipt,
    json,
    keepLocal,
  }: Readonly<{ chooseManual?: boolean; dropReceipt: boolean; json: string; keepLocal: boolean }>,
  storedLocal: DeviceLocalState | undefined,
): { json: string; loaded: AdoptedProgress } => {
  const loaded = readCaptured(json);
  if (keepLocal && storedLocal) {
    loaded.local = storedLocal;
  }
  if (chooseManual === true) {
    loaded.local = withChosenLane(loaded.local);
  }
  if (chooseManual === true || dropReceipt) {
    loaded.local = countBackedUpFacts(loaded);
  }
  if (dropReceipt) {
    loaded.local = withoutReceipt(loaded.local);
  }
  return { json: serializeStoredProgress(loaded, loaded.local), loaded };
};

const planLocalPatch = (
  base: ProgressSnapshot & Readonly<{ local: DeviceLocalState }>,
  update: (stored: DeviceLocalState) => DeviceLocalState | undefined,
): { json: string; local: DeviceLocalState } | undefined => {
  const local = update(base.local);
  return local && { json: serializeStoredProgress(base, local), local };
};

interface StagedLaneStart {
  readonly clockBase: null | string;
  readonly clockFarm: FarmIdentity | null;
  readonly day: SaveDay;
  readonly lane: SyncLane;
  readonly staged: Mutable<Omit<LoadedProgress, "local">>;
  readonly stamp?: SyncApplyStamp;
}

/** Layers the clock edits captured at lane start, then the save, over the stored clock. */
const planLaneStart = (
  { clockBase, clockFarm, day, lane, staged, stamp }: StagedLaneStart,
  stored: LoadedProgress | undefined,
  liveLocal: DeviceLocalState,
): { json: string; loaded: AdoptedProgress } => {
  const baseline = clockBase === null ? undefined : readProgressBlob(clockBase, "repair");
  const baseClock =
    baseline?.kind === "ok" ? baseline.loaded.worldState : createDefaultWorldState();
  const clock = stored
    ? rebaseWorldDay(stored.worldState, baseClock, staged.worldState)
    : staged.worldState;
  const incoming = staged.lastImport?.identity;
  const farmChanged =
    incoming &&
    (compareFarms(clockFarm, incoming) === "different" ||
      compareFarms(stored?.lastImport?.identity ?? null, incoming) === "different");
  const local = startLaneLocal(stored?.local ?? liveLocal, lane, stamp);
  const loaded = {
    ...staged,
    local,
    worldState: applySaveDay(farmChanged === true ? withoutRecordedDay(clock) : clock, day),
  };
  return { json: serializeStoredProgress(loaded, local), loaded };
};

interface BackupReplacementQuestion {
  readonly id: string;
  readonly snapshot: string;
}

type SyncWriteFailure = "switch-failed" | "write-failed";
type SyncWritePlan =
  | {
      readonly failure: SyncWriteFailure;
      readonly json: string;
      readonly kind: "write";
      readonly loaded: Stateful<AdoptedProgress>;
      readonly result: SyncResult;
    }
  | {
      readonly farmName: null | string;
      readonly kind: "replace-backup";
      readonly savedAt: number;
      readonly snapshot: string;
    }
  | { readonly kind: "outcome"; readonly outcome: Exclude<SyncApplyOutcome, { kind: "applied" }> };

type PlannedRequest = Omit<SyncApplyRequest, "wantsLane">;

const withFarmName = (question: SyncQuestion, farmName: null | string): SyncApplyQuestion =>
  question.kind === "farm" ? { ...question, farmName } : question;

/** Compares a synced save with the stored progress. Questions about the farm get its name. */
const compareSyncedSave = (
  base: LoadedProgress,
  request: PlannedRequest,
  fresh: Omit<LoadedProgress, "local">,
): { kind: "applied"; result: SyncResult } | Extract<SyncApplyOutcome, { kind: "ask" }> => {
  const outcome = applySyncBundle(
    { farm: base.lastImport?.identity ?? null, history: base.history, progress: base.progress },
    { extraction: request.extraction, farm: request.metadata.identity },
    {
      answers: request.answers,
      fresh: { farm: null, history: fresh.history, progress: fresh.progress },
    },
  );
  if (outcome.kind !== "ask") {
    return outcome;
  }
  const { farmName } = request.metadata;
  const questions = outcome.questions.map((question) => withFarmName(question, farmName));
  return { kind: "ask", questions };
};

/** Asks before a farm switch replaces a backup, unless the player accepted this very swap. */
const askToReplaceBackup = (
  local: DeviceLocalState,
  request: PlannedRequest,
  backupQuestion: BackupReplacementQuestion | undefined,
): Extract<SyncWritePlan, { kind: "replace-backup" }> | undefined => {
  const replaced = readFarmSwitchBackup(local);
  if (!replaced) {
    return undefined;
  }
  const snapshot = JSON.stringify([request.metadata.identity, replaced]);
  return backupQuestion?.snapshot === snapshot && request.answers[backupQuestion.id] === "accept"
    ? undefined
    : {
        farmName: replaced.farmName,
        kind: "replace-backup",
        savedAt: replaced.savedAt,
        snapshot,
      };
};

const syncedProgress = (
  base: LoadedProgress,
  { result, retained }: Readonly<{ result: SyncResult; retained: RetainedProgress }>,
  request: PlannedRequest,
): ProgressSnapshot => {
  const { history, progress } = result.state;
  // Declining a rollback keeps both the current farm's names and its clock.
  if (result.rollback === "declined") {
    return {
      history,
      lastImport: base.lastImport,
      progress,
      retained,
      worldState: base.worldState,
    };
  }
  const clock = result.farmSwitch ? withoutRecordedDay(base.worldState) : base.worldState;
  return {
    history,
    lastImport: { ...request.metadata, identity: result.state.farm ?? request.metadata.identity },
    progress,
    retained,
    worldState: applySaveDay(clock, request.day),
  };
};

interface SyncWriteContext {
  readonly backupQuestion: BackupReplacementQuestion | undefined;
  readonly fresh: Omit<LoadedProgress, "local">;
  readonly local: DeviceLocalState;
  readonly now: number;
}

/** Plans a synced save, its receipt, & any farm-switch backup as one stored value. */
const planSyncApply = (
  base: LoadedProgress,
  request: PlannedRequest,
  { backupQuestion, fresh, local, now }: SyncWriteContext,
): SyncWritePlan => {
  if (receiptCovers(local.syncReceipt, request.receipt)) {
    return { kind: "outcome", outcome: { kind: "skipped" } };
  }
  const outcome = compareSyncedSave(base, request, fresh);
  if (outcome.kind === "ask") {
    return { kind: "outcome", outcome };
  }
  const { result } = outcome;
  const question = result.farmSwitch
    ? askToReplaceBackup(local, request, backupQuestion)
    : undefined;
  if (question) {
    return question;
  }
  return planSyncWrite(result, syncedJson(base, local, { fresh, now, request, result }));
};

/** The stored value for an applied save, or `null` when a farm switch's backup doesn't fit. */
const syncedJson = (
  base: LoadedProgress,
  local: DeviceLocalState,
  {
    fresh,
    now,
    request,
    result,
  }: Readonly<{
    fresh: Omit<LoadedProgress, "local">;
    now: number;
    request: PlannedRequest;
    result: SyncResult;
  }>,
): null | string => {
  const { retained } = result.farmSwitch ? fresh : base;
  const next = syncedProgress(base, { result, retained }, request);
  const nextLocal = { ...local, ...stampedLocal(local.syncFreshness, request) };
  return result.farmSwitch
    ? serializeFarmSwitch(next, base, { local: nextLocal, savedAt: now })
    : serializeStoredProgress(next, nextLocal);
};

const planSyncWrite = (result: SyncResult, built: null | string): SyncWritePlan => {
  const failure = result.farmSwitch ? "switch-failed" : "write-failed";
  const written = built === null ? undefined : readProgressBlob(built, "repair");
  if (written?.kind !== "ok") {
    return { kind: "outcome", outcome: { kind: failure } };
  }
  // Match what the adopted state serializes so the auto-save has nothing left to write.
  const json = serializeStoredProgress(written.loaded, written.loaded.local);
  return { failure, json, kind: "write", loaded: written.loaded, result };
};

export { planLaneStart, planLocalPatch, planReplacement, planStoredWrite, planSyncApply };
export type { BackupReplacementQuestion, StagedLaneStart };
