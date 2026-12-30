import {
  PROGRESS_FIELDS,
  PROGRESS_FIELD_SPECS,
  PROGRESS_LIST_FIELDS,
} from "#lib/engine/progress-fields.js";
import type { ProgressHistory } from "#lib/engine/provenance.js";
import type { DeviceLocalState } from "#lib/sync/lane-state.js";
import type { SaveImportMetadata } from "#lib/types/save-identity.js";
import type { ProgressState } from "#lib/types/user-progress.js";
import { CURRENT_SERIALIZATION_VERSION } from "#lib/types/user-progress.js";
import type { DeepReadonly } from "#lib/utils/deep-readonly.js";
import { recordEntries, recordFromKeys } from "#lib/utils/record.js";

import type { RetainedProgress, WorldState } from "./loaded-progress.js";
import type { SerializedState } from "./schemas.js";

const sortedUnion = (known: Iterable<string>, retained: readonly string[] = []): string[] =>
  [...new Set([...known, ...retained])].toSorted();

/** Known entries that pass `keep`, then retained entries under keys the known side lacks. */
const mergeRecord = <Value>(
  known: Readonly<Partial<Record<string, Value>>>,
  retained: Readonly<Record<string, Value>>,
  keep: (value: Value) => boolean,
): Record<string, Value> => {
  const merged: Record<string, Value> = Object.fromEntries(
    recordEntries(known).filter(([, value]) => keep(value)),
  );
  for (const [id, value] of Object.entries(retained)) {
    if (!Object.hasOwn(known, id)) {
      merged[id] = value;
    }
  }
  return merged;
};

const mergeAnimalIds = (
  known: DeepReadonly<Partial<Record<string, Set<string>>>>,
  retained: Readonly<Record<string, readonly string[]>>,
): Record<string, string[]> => {
  const merged: Record<string, string[]> = Object.fromEntries(
    recordEntries(known).map(([animalId, ids]) => [animalId, sortedUnion(ids, retained[animalId])]),
  );
  for (const [animalId, ids] of Object.entries(retained)) {
    merged[animalId] ??= sortedUnion(ids);
  }
  return merged;
};

/**
 * Writes exactly the fields of {@link SerializedState}, plus the retained entries this build
 * couldn't place. Unrecognized fields in a loaded blob are dropped rather than carried forward, so
 * renamed keys don't linger.
 */
const serializeProgress = (snapshot: ProgressSnapshot): string =>
  JSON.stringify(serializedState(snapshot));

/** Everything a backup holds, as the store keeps it. */
interface ProgressSnapshot {
  // Not DeepReadonly: its JsonValue resolutions are too deep for the compiler to map.
  readonly history: Readonly<ProgressHistory>;
  /** The last manual import; absent writes `null`. */
  readonly lastImport?: null | SaveImportMetadata;
  readonly progress: ProgressState;
  readonly retained: RetainedProgress;
  readonly worldState: Readonly<WorldState>;
}

/**
 * The stored form: the backup plus this device's `local` section, which only storage holds. An
 * empty section is left out, so storage stays byte-identical to a backup until sync fills it.
 */
const serializeStoredProgress = (snapshot: ProgressSnapshot, local: DeviceLocalState): string => {
  const backup = serializedState(snapshot);
  const present = Object.values(local).some((value) => value !== undefined);
  return JSON.stringify(present ? { local, ...backup } : backup);
};

/**
 * A stored blob as a backup: the same JSON without this device's `local` section. Used for a newer
 * build's blob this one can't otherwise read, so only the section's top-level key is touched.
 */
const withoutDeviceLocal = (json: string): string => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return json;
  }
  if (typeof parsed !== "object" || parsed === null || !("local" in parsed)) {
    return json;
  }
  const { local: _local, ...backup } = parsed;
  return JSON.stringify(backup);
};

const sortedRecord = <Value>(record: Readonly<Record<string, Value>>): Record<string, Value> =>
  Object.fromEntries(
    Object.entries(record).toSorted(([left], [right]) => left.localeCompare(right, "en")),
  );

// Preserve the existing JSON byte order so old and new tabs agree on whether storage changed.
const SERIALIZED_FIELD_ORDER = (
  [...PROGRESS_FIELDS, "provenance", "resolutions"] as const
).toSorted();

const serializedFields = ({ history, progress, retained }: ProgressSnapshot) => {
  const lists = recordFromKeys(PROGRESS_LIST_FIELDS, (field) =>
    sortedUnion(progress[field], retained.lists[field]),
  );
  return {
    ...lists,
    animalCosmetics: mergeAnimalIds(progress.animalCosmetics, retained.animalCosmetics),
    animals: mergeAnimalIds(progress.animals, retained.animals),
    breakUpsDisabled: progress.breakUpsDisabled,
    childChoice: progress.childChoice,
    hasUpperFloor: progress.hasUpperFloor,
    heartLevels: mergeRecord(progress.heartLevels, retained.heartLevels, (level) => level > 0),
    mineFloor: progress.mineFloor,
    provenance: sortedRecord(history.provenance),
    questStates: mergeRecord(
      progress.questStates,
      retained.questStates,
      (state) => state !== PROGRESS_FIELD_SPECS.questStates.default,
    ),
    reachedSeason: progress.reachedSeason,
    renown: progress.renown,
    resolutions: sortedRecord(history.resolutions),
    skillLevels: mergeRecord(progress.skillLevels, retained.skillLevels, (level) => level > 0),
    villagerRelationships: mergeRecord(
      progress.villagerRelationships,
      retained.villagerRelationships,
      (relationship) => relationship !== PROGRESS_FIELD_SPECS.villagerRelationships.default,
    ),
  } satisfies Required<Pick<SerializedState["progress"], (typeof SERIALIZED_FIELD_ORDER)[number]>>;
};

const serializedState = (snapshot: ProgressSnapshot): SerializedState => {
  const { history, lastImport, worldState } = snapshot;
  const fields = serializedFields(snapshot);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- SERIALIZED_FIELD_ORDER holds every key of `fields`, which `satisfies` checks above
  const ordered = Object.fromEntries(
    SERIALIZED_FIELD_ORDER.map((field) => [field, fields[field]]),
  ) as typeof fields;
  return {
    lastImport: lastImport ?? null,
    progress: {
      ...(history.lastSavePlaytime === undefined
        ? {}
        : { lastSavePlaytime: history.lastSavePlaytime }),
      ...(history.lastSaveUnordered ? { lastSaveUnordered: true } : {}),
      ...ordered,
    },
    version: CURRENT_SERIALIZATION_VERSION,
    worldState: {
      ...(worldState.day === undefined ? {} : { day: worldState.day }),
      ...(worldState.saveDate === undefined ? {} : { saveDate: worldState.saveDate }),
      season: worldState.season,
      weather: worldState.weather,
      ...(worldState.year === undefined ? {} : { year: worldState.year }),
    },
  };
};

export { serializedState, serializeProgress, serializeStoredProgress, withoutDeviceLocal };
export type { ProgressSnapshot };
