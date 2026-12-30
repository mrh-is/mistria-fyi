import { safeParse } from "valibot";

import { factKey, progressFacts } from "#lib/engine/provenance.js";
import { CURRENT_SERIALIZATION_VERSION } from "#lib/types/user-progress.js";
import { recordEntries } from "#lib/utils/record.js";

import type { LoadedProgress } from "./loaded-progress.js";
import { normalizeBlob } from "./normalize.js";
import { RepairBlobSchema } from "./schemas.js";

/** A parsed blob on its way up the migration chain. */
type StoredDocument = Readonly<Record<string, unknown>>;

type Migration = (document: StoredDocument) => StoredDocument;

/**
 * `MIGRATIONS[n]` turns a version `n − 1` document into version `n`. Version 1 is the launch
 * format, so its step is the identity & the chain's base. A format change bumps
 * `CURRENT_SERIALIZATION_VERSION`, adds the step that produces it, and adds its fixture under
 * `progress-storage-fixtures/`; `progress-storage.test.ts` fails until all three exist.
 */
const MIGRATIONS: Readonly<Partial<Record<number, Migration>>> = {
  1: (document) => document,
  // Earlier clocks recorded the season but have no day number to backfill.
  10: (document) => document,
  // Older clocks have no game year or original save date to backfill.
  11: (document) => document,
  // Earlier builds recorded neither an identity nor an import timestamp. Do not invent either.
  2: (document) => ({ ...document, lastImport: null }),
  // Version 3 adds provenance & resolutions. Every fact a version 2 blob holds predates provenance,
  // so it's marked `unknown`; nothing has been resolved yet. The facts are read the way hydration
  // reads them, so each key names a fact it stores.
  3: (document) => {
    if (!isPlainObject(document.progress)) {
      return document;
    }
    const read = safeParse(RepairBlobSchema, document);
    if (!read.success) {
      return document;
    }
    const loaded = normalizeBlob(read.output);
    const provenance = {
      ...Object.fromEntries(storedFactKeys(loaded).map((key) => [key, { source: "unknown" }])),
      // A cascade hydration applied is the app's inference, recorded as such.
      ...loaded.history.provenance,
    };
    return { ...document, progress: { ...document.progress, provenance, resolutions: {} } };
  },
  // Dates was a duplicate manual checklist, not evidence of acquiring an inspiration item.
  // Retire it without changing canonical Almanac progress or its history.
  4: (document) => {
    if (!isPlainObject(document.progress)) {
      return document;
    }
    const progress = Object.fromEntries(
      Object.entries(document.progress).filter(([key]) => key !== "dates" && key !== "legacyDates"),
    );
    for (const field of ["provenance", "resolutions"]) {
      const history = progress[field];
      if (isPlainObject(history)) {
        progress[field] = Object.fromEntries(
          Object.entries(history).filter(([key]) => !key.startsWith("dates/")),
        );
      }
    }
    return { ...document, progress };
  },
  5: (document) => document,
  // Version 6 lets a completed quest's provenance name its obtained moment's source. An older
  // quest has no record of that moment, so nothing is backfilled & it draws in its own source.
  6: (document) => document,
  // Version 7 records that the last applied save's playtime couldn't be read. An older blob has no
  // such record, so edits after it keep carrying the baseline playtime, as they did.
  7: (document) => document,
  // Version 8 retires the row windows & the “Completed” switch, which the shelves replace. Launch
  // blobs carried `showCompleted`; no later format declares either field.
  8: ({ availabilityWindows: _windows, showCompleted: _completed, ...document }) => document,
  // Version 9 records this device's tracking lane, which must be chosen before anything is checked
  // off by hand. A device with a sync lane is on the sync lane; any other device that stored
  // progress was tracking by hand. One with nothing stored chooses when it first checks something.
  9: (document) => {
    const local = isPlainObject(document.local) ? document.local : {};
    if (local.trackingLane !== undefined) {
      return document;
    }
    if (isPlainObject(local.syncLane)) {
      return { ...document, local: { ...local, trackingLane: "sync" } };
    }
    if (!storesAnyFact(document)) {
      return document;
    }
    return { ...document, local: { ...local, trackingLane: "manual" } };
  },
};

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The key of every fact loaded progress holds, retained unknown IDs included. */
const storedFactKeys = ({
  progress,
  retained,
}: Pick<LoadedProgress, "progress" | "retained">): string[] => [
  ...progressFacts(progress).keys(),
  ...recordEntries(retained.lists).flatMap(([field, ids]) => ids.map((id) => factKey(field, id))),
  ...(["animalCosmetics", "animals"] as const).flatMap((field) =>
    recordEntries(retained[field]).flatMap(([animalId, ids]) =>
      ids.map((id) => factKey(field, animalId, id)),
    ),
  ),
  ...(["heartLevels", "questStates", "skillLevels", "villagerRelationships"] as const).flatMap(
    (field) => Object.keys(retained[field]).map((id) => factKey(field, id)),
  ),
];

/** Whether a migrated document holds any progress fact, read the way hydration reads it. */
const storesAnyFact = (document: StoredDocument): boolean => {
  if (!isPlainObject(document.progress)) {
    return false;
  }
  const read = safeParse(RepairBlobSchema, document);
  return read.success && storedFactKeys(normalizeBlob(read.output)).length > 0;
};

interface MigrationChain {
  readonly migrations?: Readonly<Partial<Record<number, Migration>>>;
  readonly to?: number;
}

/**
 * Runs every step after `from` up to `to`, stamping each result with the version it produced. Throws
 * on a gap in the chain, which is a build error rather than bad data.
 */
const migrateDocument = (
  document: StoredDocument,
  from: number,
  { migrations = MIGRATIONS, to = CURRENT_SERIALIZATION_VERSION }: MigrationChain = {},
): StoredDocument => {
  let migrated = document;
  for (let version = from + 1; version <= to; version++) {
    const step = migrations[version];
    if (!step) {
      throw new Error(`No storage migration produces version ${version}`);
    }
    migrated = { ...step(migrated), version };
  }
  return migrated;
};

export { isPlainObject, migrateDocument, MIGRATIONS };
export type { Migration, StoredDocument };
