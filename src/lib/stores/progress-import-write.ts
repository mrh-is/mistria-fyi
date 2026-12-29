import { questStateRank } from "#lib/engine/domain-primitives.js";
import { applyEngagementCascade } from "#lib/engine/household-merge.js";
import type { ProgressField } from "#lib/engine/progress-fields.js";
import { changedFacts, editPlaytime, holdsGuess, progressFacts } from "#lib/engine/provenance.js";
import type { FactProvenance, ProgressHistory } from "#lib/engine/provenance.js";
import { getPartnerId, getSpouseId } from "#lib/engine/relationships.js";
import {
  compareFarms,
  creationVersionsDiffer,
  mergeFarmIdentity,
} from "#lib/engine/save-identity.js";
import { applyAdditiveSave, mergeProgress } from "#lib/engine/save-progress.js";
import { applySaveDay, rebaseWorldDay, withoutRecordedDay } from "#lib/engine/world-state.js";
import type { SaveDay } from "#lib/engine/world-state.js";
import type { DeviceLocalState } from "#lib/sync/lane-state.js";
import type { FarmIdentity, SaveImportMetadata } from "#lib/types/save-identity.js";
import type { MergeResult, ProgressState } from "#lib/types/user-progress.js";
import { hasText } from "#lib/utils/has-text.js";
import { isRecord, recordEntries } from "#lib/utils/record.js";

import {
  createDefaultWorldState,
  emptyProgressHistory,
  readProgressBlob,
  serializeStoredProgress,
} from "./progress-storage.js";
import type { LoadedProgress, RetainedProgress, WorldState } from "./progress-storage.js";

interface ManualImportOptions {
  confirmedFarm?: string;
  day?: SaveDay;
  metadata?: SaveImportMetadata;
  playtime?: number;
}

interface ManualFarmQuestion {
  farm: string;
  kind: "ask";
  reason: "different" | "unnumbered";
}

type ManualImportOutcome =
  | { kind: "applied"; result: MergeResult }
  | { kind: "busy" | "newer-data" | "sync-active" | "write-failed" }
  | ManualFarmQuestion;

interface ManualImport {
  base: null | string;
  before: string;
  fallbackClockBase?: null | string;
  imported: Partial<ProgressState>;
  options: ManualImportOptions;
}

interface ManualImportEdits {
  clock: WorldState;
  /** Set if the tab adopted a different progress object while the import waited. */
  clockBase?: null | string;
  progress?: Pick<LoadedProgress, "history" | "progress">;
}

type ManualImportPlan =
  | {
      json: string;
      kind: "write";
      live: LoadedProgress;
      local: DeviceLocalState;
      result: MergeResult;
    }
  | ManualFarmQuestion;

interface ImportClocks {
  captured: WorldState;
  /** The stored clock with the edits this tab made before the import. */
  merged: WorldState;
  stored: WorldState;
}

/** The confirmed import merged into stored progress, with what later live edits rebase against. */
interface MergedImport {
  clocks: ImportClocks;
  farmChanged: boolean;
  loaded: LoadedProgress;
  /** The playtime an edit made right after this import carries. */
  playtime: number | undefined;
  result: MergeResult;
}

const requireSnapshot = (json: string, message: string): LoadedProgress => {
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
  captured: LoadedProgress,
  current: LoadedProgress | undefined,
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
  loaded.local.trackingLane ??= loaded.local.syncLane ? "sync" : "manual";
  return { clocks, farmChanged, loaded, playtime: editPlaytime(captured.history), result };
};

const mergeWithStored = (
  { base, fallbackClockBase, options }: ManualImport,
  captured: LoadedProgress,
  current: LoadedProgress | undefined,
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
  live: LoadedProgress,
  original: LoadedProgress,
  {
    history,
    playtime,
    progress,
  }: { playtime: number | undefined } & Pick<LoadedProgress, "history" | "progress">,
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
  }: { edits: ManualImportEdits; merged: MergedImport; request: ManualImport },
): LoadedProgress => {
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

/**
 * A confirmation is valid only for the farms compared in this write. The captured progress can
 * also conflict with the stored farm when another tab changed farms without a storage event.
 */
const manualFarmQuestion = (
  captured: FarmIdentity | null,
  stored: FarmIdentity | null,
  incoming: FarmIdentity | null,
): ManualFarmQuestion | undefined => {
  const different =
    manualFarmsDiffer(captured, stored) ||
    manualFarmsDiffer(captured, incoming) ||
    manualFarmsDiffer(stored, incoming);
  const unnumbered =
    incoming?.saveNumber === null && Boolean(captured?.saveNumber ?? stored?.saveNumber);
  if (!different && !unnumbered) {
    return undefined;
  }

  return {
    farm: JSON.stringify(
      [captured, stored, incoming].map((identity) => {
        if (!identity) {
          return null;
        }
        const { creationVersion: version, saveNumber } = identity;
        return [saveNumber, version && [version.major, version.minor, version.patch, version.pre]];
      }),
    ),
    kind: "ask",
    reason: different ? "different" : "unnumbered",
  };
};

const manualFarmsDiffer = (
  tracked: FarmIdentity | null,
  incoming: FarmIdentity | null,
): boolean => {
  if (!tracked || !incoming) {
    return false;
  }
  const match = compareFarms(tracked, incoming);
  return (
    match === "different" ||
    (match === "unidentified" &&
      creationVersionsDiffer(tracked.creationVersion, incoming.creationVersion))
  );
};

const importMetadata = (
  tracked: FarmIdentity | null,
  metadata: SaveImportMetadata,
): SaveImportMetadata => {
  const { identity } = metadata;
  if (identity.saveNumber === null && hasText(tracked?.saveNumber)) {
    return { ...metadata, identity: tracked };
  }
  return {
    ...metadata,
    identity:
      compareFarms(tracked, identity) === "same" ? mergeFarmIdentity(tracked, identity) : identity,
  };
};

interface CapturedImportHistory {
  baseHistory: ProgressHistory;
  importedSave: boolean;
}

/** Reconciles the captured preview, including unsaved edits, with what another tab stored. */
const mergeCapturedImport = (
  stored: LoadedProgress,
  captured: LoadedProgress,
  { baseHistory, importedSave }: CapturedImportHistory,
): LoadedProgress => {
  const storedFacts = progressFacts(stored.progress);
  mergeProgress(stored.progress, captured.progress);
  mergeRetainedProgress(stored.retained, captured.retained);
  if (importedSave) {
    stored.lastImport = captured.lastImport;
  }
  const mergedFacts = progressFacts(stored.progress);
  const capturedFacts = progressFacts(captured.progress);
  const storedProvenance = stored.history.provenance;
  // A save agreeing with a fact already stored leaves its provenance alone, unless the save
  // confirms a guess for the value the merge kept.
  rebaseHistory(
    stored.history,
    { after: captured.history, before: baseHistory },
    {
      appliedSave: importedSave,
      keepTarget: (key, { source }) =>
        (source === "save" || source === "unknown") &&
        !(
          source === "save" &&
          Object.hasOwn(storedProvenance, key) &&
          holdsGuess(storedProvenance[key]) &&
          capturedFacts.get(key) === mergedFacts.get(key)
        ) &&
        storedFacts.has(key) &&
        storedFacts.get(key) === mergedFacts.get(key),
    },
  );
  return stored;
};

const raiseLevels = (
  target: Record<string, number>,
  imported: Readonly<Record<string, number>>,
): void => {
  for (const [id, level] of recordEntries(imported)) {
    target[id] = Math.max(target[id] ?? 0, level);
  }
};

/** Retain unknown IDs from both sides of an additive import; opaque relationship conflicts keep storage. */
const mergeRetainedProgress = (target: RetainedProgress, imported: RetainedProgress): void => {
  for (const field of ["animalCosmetics", "animals", "lists"] as const) {
    const entries: Record<string, string[] | undefined> = target[field];
    for (const [id, values] of recordEntries(imported[field])) {
      entries[id] = [...new Set([...(entries[id] ?? []), ...values])];
    }
  }
  raiseLevels(target.heartLevels, imported.heartLevels);
  raiseLevels(target.skillLevels, imported.skillLevels);
  for (const [id, value] of recordEntries(imported.questStates)) {
    if (questStateRank(value) > questStateRank(target.questStates[id] ?? "none")) {
      target.questStates[id] = value;
    }
  }
  target.villagerRelationships = {
    ...imported.villagerRelationships,
    ...target.villagerRelationships,
  };
};

/** Types progress by field, so {@link rebaseFields} can walk it by key. */
const rebaseProgressFields = (
  target: Record<ProgressField, unknown>,
  before: Record<ProgressField, unknown>,
  after: Record<ProgressField, unknown>,
): void => {
  rebaseFields(target, before, after);
};

/** Rebase only edits made after confirmation; unchanged fields retain concurrent stored progress. */
const rebaseProgressEdits = (
  target: ProgressState,
  before: ProgressState,
  after: ProgressState,
): void => {
  rebaseProgressFields(target, before, after);
  const beforeSpouse = getSpouseId(before.villagerRelationships);
  const afterSpouse = getSpouseId(after.villagerRelationships);
  if (
    beforeSpouse !== afterSpouse ||
    getPartnerId(before.villagerRelationships) !== getPartnerId(after.villagerRelationships) ||
    (before.childChoice !== after.childChoice &&
      getSpouseId(target.villagerRelationships) !== afterSpouse)
  ) {
    // A later change of partners keeps that household together. A child choice must also stay
    // with the spouse it was made for.
    target.villagerRelationships = { ...after.villagerRelationships };
    target.breakUpsDisabled = after.breakUpsDisabled;
    target.childChoice = after.childChoice;
  } else {
    applyEngagementCascade(target.villagerRelationships, target.breakUpsDisabled);
  }
};

interface HistoryChange {
  after: Readonly<ProgressHistory>;
  before: Readonly<ProgressHistory>;
}

interface HistoryRebasePolicy {
  appliedSave?: boolean;
  keepTarget?: (key: string, entry: FactProvenance) => boolean;
}

/**
 * Rebases history as {@link rebaseProgressEdits} rebases progress: each entry `after` added,
 * changed, or removed since `before` applies to `target`, and every other entry keeps `target`'s.
 * Entries are whole, so a fact's source & playtime always come from the same recording. The last
 * save's baseline is whole too, and `appliedSave` says `after` applied a save.
 */
const rebaseHistory = (
  target: ProgressHistory,
  { before, after }: HistoryChange,
  { keepTarget, appliedSave = false }: HistoryRebasePolicy = {},
): void => {
  rebaseEntries(
    target.provenance,
    { after: after.provenance, before: before.provenance },
    keepTarget,
  );
  rebaseEntries(target.resolutions, { after: after.resolutions, before: before.resolutions });
  // The baseline's two fields describe one save, so they move together. A save `after` applied
  // replaces it even when the save left it as it was.
  if (
    appliedSave ||
    before.lastSavePlaytime !== after.lastSavePlaytime ||
    before.lastSaveUnordered !== after.lastSaveUnordered
  ) {
    if (after.lastSavePlaytime === undefined) {
      delete target.lastSavePlaytime;
    } else {
      target.lastSavePlaytime = after.lastSavePlaytime;
    }
    if (after.lastSaveUnordered === undefined) {
      delete target.lastSaveUnordered;
    } else {
      target.lastSaveUnordered = after.lastSaveUnordered;
    }
  }
};

const withPlaytime = <Record extends { playtime?: number }>(
  record: Record,
  playtime: number | undefined,
): Record => {
  const copy = { ...record };
  if (playtime === undefined) {
    delete copy.playtime;
  } else {
    copy.playtime = playtime;
  }
  return copy;
};

interface ImportHistoryChange {
  after: ProgressHistory;
  before: ProgressHistory;
}

interface ImportEditTiming {
  changed: string[];
  playtime: number | undefined;
}

/** Edits made after import confirmation carry the accepted save's playtime once it lands. */
const rebaseImportEdits = (
  target: ProgressHistory,
  { before, after }: ImportHistoryChange,
  { changed, playtime }: ImportEditTiming,
): void => {
  rebaseHistory(target, { after, before });
  const previous = editPlaytime(before);
  for (const key of changed) {
    const record = Object.hasOwn(after.provenance, key) ? after.provenance[key] : undefined;
    if (record?.source === "manual" || record?.source === "inferred") {
      target.provenance[key] =
        record.playtime === previous ? withPlaytime(record, playtime) : { ...record };
    }
  }
};

interface EntryChanges<Value> {
  after: Readonly<Record<string, Value>>;
  before: Readonly<Record<string, Value>>;
}

/** As {@link rebaseHistory}, entry by entry; `keepTarget` keeps `target`'s for a changed entry. */
const rebaseEntries = <Value>(
  target: Record<string, Value>,
  { before, after }: EntryChanges<Value>,
  keepTarget?: (key: string, entry: Value) => boolean,
): void => {
  const mergeKey = (key: string): void => {
    if (JSON.stringify(before[key]) === JSON.stringify(after[key])) {
      return;
    }
    if (Object.hasOwn(after, key) && keepTarget?.(key, after[key]) === true) {
      return;
    }
    if (Object.hasOwn(after, key)) {
      target[key] = after[key];
    } else {
      Reflect.deleteProperty(target, key);
    }
  };
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    mergeKey(key);
  }
};

const readImportSnapshot = (json: null | string | undefined): LoadedProgress | undefined => {
  const read = typeof json === "string" ? readProgressBlob(json, "repair") : undefined;
  return read?.kind === "ok" ? read.loaded : undefined;
};

interface ImportedDay {
  day: SaveDay | undefined;
  farmChanged: boolean;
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

const rebaseSet = (
  target: Set<unknown>,
  before: ReadonlySet<unknown>,
  after: ReadonlySet<unknown>,
): void => {
  for (const value of before) {
    if (!after.has(value)) {
      target.delete(value);
    }
  }
  for (const value of after) {
    if (!before.has(value)) {
      target.add(value);
    }
  }
};

const rebaseFields = (
  target: Record<string, unknown>,
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): void => {
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const previous = before[key];
    const current = after[key];
    const destination = target[key];
    if (previous instanceof Set && current instanceof Set && destination instanceof Set) {
      rebaseSet(destination, previous, current);
    } else if (isRecord(previous) && isRecord(current) && isRecord(destination)) {
      rebaseFields(destination, previous, current);
    } else if (previous !== current) {
      if (Object.hasOwn(after, key)) {
        target[key] = current;
      } else {
        Reflect.deleteProperty(target, key);
      }
    }
  }
};

export { planManualImport };
export type { ManualImport, ManualImportOutcome };
