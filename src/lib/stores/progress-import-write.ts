import { changedFacts, editPlaytime, progressFacts } from "#lib/engine/provenance.js";
import { applyAdditiveSave } from "#lib/engine/save-progress.js";
import type { SaveDay } from "#lib/engine/world-state.js";
import { applySaveDay, rebaseWorldDay, withoutRecordedDay } from "#lib/engine/world-state.js";
import { withChosenLane } from "#lib/sync/lane-state.js";
import type { DeviceLocalState } from "#lib/sync/lane-state.js";
import type { SaveImportMetadata } from "#lib/types/save-identity.js";
import type { MergeResult, ProgressState } from "#lib/types/user-progress.js";
import type { Stateful } from "#lib/utils/mutable.js";

import type { ManualFarmQuestion } from "./progress-import-write/farms.js";
import {
  importMetadata,
  manualFarmQuestion,
  manualFarmsDiffer,
} from "./progress-import-write/farms.js";
import { mergeCapturedImport } from "./progress-import-write/merge-captured.js";
import { rebaseImportEdits, rebaseProgressEdits } from "./progress-import-write/rebase.js";
import { readProgressBlob } from "./progress-storage.js";
import type {
  AdoptedProgress,
  LoadedProgress,
  WorldState,
} from "./progress-storage/loaded-progress.js";
import {
  createDefaultWorldState,
  emptyProgressHistory,
} from "./progress-storage/loaded-progress.js";
import { serializeStoredProgress } from "./progress-storage/serialize.js";

interface ManualImportOptions {
  readonly confirmedFarm?: string;
  readonly day?: SaveDay;
  readonly metadata?: SaveImportMetadata;
  readonly playtime?: number;
}

type ManualImportOutcome =
  | { readonly kind: "applied"; readonly result: MergeResult }
  | { readonly kind: "busy" | "newer-data" | "sync-active" | "write-failed" }
  | ManualFarmQuestion;

interface ManualImport {
  readonly base: null | string;
  readonly before: string;
  readonly fallbackClockBase?: null | string;
  readonly imported: Partial<ProgressState>;
  readonly options: ManualImportOptions;
}

interface ManualImportEdits {
  readonly clock: WorldState;
  /** Set if the tab adopted a different progress object while the import waited. */
  readonly clockBase?: null | string;
  readonly progress?: Pick<LoadedProgress, "history" | "progress">;
}

type ManualImportPlan =
  | {
      readonly json: string;
      readonly kind: "write";
      readonly live: Stateful<AdoptedProgress>;
      readonly local: DeviceLocalState;
      readonly result: MergeResult;
    }
  | ManualFarmQuestion;

interface ImportClocks {
  readonly captured: WorldState;
  /** The stored clock with the edits this tab made before the import. */
  readonly merged: WorldState;
  readonly stored: WorldState;
}

/** The confirmed import merged into stored progress, with what later live edits rebase against. */
interface MergedImport {
  readonly clocks: ImportClocks;
  readonly farmChanged: boolean;
  readonly loaded: Stateful<AdoptedProgress>;
  /** The playtime an edit made right after this import carries. */
  readonly playtime: number | undefined;
  readonly result: MergeResult;
}

const requireSnapshot = (json: string, message: string): AdoptedProgress => {
  const snapshot = readImportSnapshot(json);
  if (!snapshot) {
    throw new Error(message);
  }
  return snapshot;
};

const importFarms = (
  { options }: ManualImport,
  captured: LoadedProgress,
  current: LoadedProgress | undefined,
) => ({
  captured: captured.lastImport?.identity ?? null,
  incoming: options.metadata?.identity ?? null,
  stored: current?.lastImport?.identity ?? null,
});

/** Compares farms and builds the stored merge, plus any live edits made after confirmation. */
const planManualImport = (
  request: ManualImport,
  stored: null | string,
  edits?: ManualImportEdits,
): ManualImportPlan => {
  const captured = requireSnapshot(request.before, "Invalid captured progress write");
  // The planner owns its decoded values. Merging them never mutates a caller's snapshot.
  const current = readImportSnapshot(stored);
  const farms = importFarms(request, captured, current);
  const question = manualFarmQuestion(farms.captured, farms.stored, farms.incoming);
  if (question && question.farm !== request.options.confirmedFarm) {
    return question;
  }
  const merged = mergeManualImport(request, captured, current);
  const { loaded } = merged;
  const json = serializeStoredProgress(loaded, loaded.local);
  return {
    json,
    kind: "write",
    live: edits ? withLaterEdits(json, { edits, merged, request }) : loaded,
    local: loaded.local,
    result: merged.result,
  };
};

const mergeManualImport = (
  request: ManualImport,
  captured: Stateful<AdoptedProgress>,
  current: Stateful<AdoptedProgress> | undefined,
): MergedImport => {
  const { day, metadata, playtime } = request.options;
  const farms = importFarms(request, captured, current);
  const farmChanged =
    manualFarmsDiffer(farms.captured, farms.incoming) ||
    manualFarmsDiffer(farms.stored, farms.incoming);
  const result = applyAdditiveSave(
    { history: captured.history, progress: captured.progress },
    request.imported,
    playtime,
  );
  if (metadata) {
    captured.lastImport = importMetadata(farms.stored ?? farms.captured, metadata);
  }
  const { clocks, loaded } = mergeWithStored(request, captured, current);
  loaded.worldState = resolveImportDay(clocks.stored, clocks.merged, { day, farmChanged });
  // A manual import chooses its lane in the same durable write as its progress.
  loaded.local = withChosenLane(loaded.local);
  return { clocks, farmChanged, loaded, playtime: editPlaytime(captured.history), result };
};

const mergeWithStored = (
  { base, fallbackClockBase, options }: ManualImport,
  captured: Stateful<AdoptedProgress>,
  current: Stateful<AdoptedProgress> | undefined,
): Pick<MergedImport, "clocks" | "loaded"> => {
  const { worldState } = captured;
  if (!current) {
    const merged = rebaseWorldDay(worldState, worldState, worldState);
    return { clocks: { captured: worldState, merged, stored: worldState }, loaded: captured };
  }
  const baseline = readImportSnapshot(base);
  const loaded = mergeCapturedImport(current, captured, {
    baseHistory: baseline?.history ?? emptyProgressHistory(),
    importedSave: options.metadata !== undefined,
  });
  const clockBase =
    baseline?.worldState ??
    readImportSnapshot(fallbackClockBase)?.worldState ??
    createDefaultWorldState();
  const merged = rebaseWorldDay(loaded.worldState, clockBase, worldState);
  return { clocks: { captured: worldState, merged, stored: loaded.worldState }, loaded };
};

const rebaseLaterProgress = (
  live: Stateful<AdoptedProgress>,
  original: LoadedProgress,
  {
    history,
    playtime,
    progress,
  }: Pick<LoadedProgress, "history" | "progress"> & Readonly<{ playtime: number | undefined }>,
): void => {
  rebaseProgressEdits(live.progress, original.progress, progress);
  const laterEdits = changedFacts(progressFacts(original.progress), progressFacts(progress));
  rebaseImportEdits(
    live.history,
    { after: history, before: original.history },
    { changed: laterEdits, playtime },
  );
};

/** The stored merge plus later edits, which stay in memory & eligible for the next auto-save. */
const withLaterEdits = (
  json: string,
  {
    edits,
    merged,
    request,
  }: Readonly<{ edits: ManualImportEdits; merged: MergedImport; request: ManualImport }>,
): AdoptedProgress => {
  const live = requireSnapshot(json, "Invalid merged progress write");
  if (edits.progress) {
    const original = requireSnapshot(request.before, "Invalid captured progress write");
    rebaseLaterProgress(live, original, { ...edits.progress, playtime: merged.playtime });
  }
  const { clocks, farmChanged } = merged;
  const laterBase = readImportSnapshot(edits.clockBase)?.worldState ?? clocks.captured;
  const liveClock = rebaseWorldDay(clocks.merged, laterBase, edits.clock);
  live.worldState = resolveImportDay(clocks.stored, liveClock, {
    day: request.options.day,
    farmChanged,
  });
  return live;
};

const readImportSnapshot = (json: null | string | undefined): AdoptedProgress | undefined => {
  const read = typeof json === "string" ? readProgressBlob(json, "repair") : undefined;
  return read?.kind === "ok" ? read.loaded : undefined;
};

interface ImportedDay {
  readonly day: SaveDay | undefined;
  readonly farmChanged: boolean;
}

/** Apply the save & normalize once, after all clock edits have been combined. */
const resolveImportDay = (
  stored: WorldState,
  clock: WorldState,
  { day, farmChanged }: ImportedDay,
): WorldState => {
  if (
    !day &&
    !farmChanged &&
    clock.season === stored.season &&
    clock.weather === stored.weather &&
    clock.day === stored.day
  ) {
    return stored;
  }
  return applySaveDay(
    farmChanged ? withoutRecordedDay(clock) : clock,
    day ?? { season: undefined, weather: undefined },
  );
};

export { planManualImport };
export type { ManualImport, ManualImportOutcome };
