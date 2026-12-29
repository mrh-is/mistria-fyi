/**
 * The persisted progress blob, which is also the JSON backup: its Valibot schema, the numbered
 * migrations that bring an older blob up to this build's version, & the reader both storage
 * hydration & backup restore go through. The repository owns storage access & the persistence
 * lifecycle; this module only turns text into progress & back.
 *
 * Each way data enters the store keeps a thin policy above validation:
 *
 * - **Hydration repairs** (`"repair"`): a malformed value falls back to its default, a malformed
 *   record entry is dropped, and only an unreadable structure is quarantined.
 * - **Backup restore is strict** (`"strict"`): any malformed or out-of-domain value rejects the whole
 *   document, so a restore never half-applies.
 * - **Save import warns** (`#lib/engine/import-save.js`): it reads the game's save, not this blob.
 *
 * Neither policy drops an ID this build's tracker data doesn't know: those entries are retained
 * beside the progress & written back, so a renamed or newer ID survives until a migration or a
 * newer build claims it.
 */
import { SvelteSet } from "svelte/reactivity";
import {
  array,
  boolean,
  check,
  custom,
  fallback,
  finite,
  integer,
  is,
  literal,
  looseObject,
  maxValue,
  minValue,
  nullable,
  number,
  object,
  optional,
  picklist,
  pipe,
  record as recordOf,
  regex,
  safeInteger,
  safeParse,
  string,
  transform,
  unknown as unknownValue,
} from "valibot";
import type { GenericSchema, InferInput, InferOutput, ObjectEntries } from "valibot";

import { trackerData, trackerIndex } from "#lib/data/index.js";
import { DAYS_PER_SEASON } from "#lib/engine/game-calendar.js";
import { applyEngagementCascade } from "#lib/engine/household-merge.js";
import { trackedPerkIds } from "#lib/engine/perk-ids.js";
import {
  PROGRESS_FIELDS,
  PROGRESS_FIELD_SPECS,
  PROGRESS_LIST_FIELDS,
} from "#lib/engine/progress-fields.js";
import type { ProgressField, ProgressListField } from "#lib/engine/progress-fields.js";
import {
  MAX_HEART_LEVEL,
  MAX_SKILL_LEVEL,
  clampLevel,
  clampMineFloor,
  clampRenownLevel,
  getMaxMineFloor,
} from "#lib/engine/progress.js";
import {
  PROVENANCE_SOURCES,
  editPlaytime,
  factKey,
  progressFacts,
} from "#lib/engine/provenance.js";
import type { ProgressHistory, ResolutionRecord } from "#lib/engine/provenance.js";
import type { WorldDay } from "#lib/engine/world-state.js";
import { DeviceLocalSchema } from "#lib/sync/lane-state.js";
import type { DeviceLocalState } from "#lib/sync/lane-state.js";
import type { SaveImportMetadata } from "#lib/types/save-identity.js";
import { SEASONS, WEATHERS } from "#lib/types/tracker-data.js";
import type {
  AnimalId,
  AnimalVariantId,
  CosmeticId,
  ItemId,
  VillagerId,
  VillagerRelationship,
} from "#lib/types/tracker-data.js";
import { CURRENT_SERIALIZATION_VERSION } from "#lib/types/user-progress.js";
import type { ProgressState, QuestState } from "#lib/types/user-progress.js";
import type { DeepReadonly } from "#lib/utils/deep-readonly.js";
import { hasKey, recordEntries, recordFromKeys, recordKeys } from "#lib/utils/record.js";

/** The latest time a `Date` can hold. */
const MAX_DATE_MS = 8_640_000_000_000_000;

// ─── Migrations ─────────────────────────────────────────────────────

/** A parsed blob on its way up the migration chain. */
type StoredDocument = Record<string, unknown>;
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
  migrations?: Readonly<Partial<Record<number, Migration>>>;
  to?: number;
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

// ─── Schema ─────────────────────────────────────────────────────────

/**
 * Version 1 backups once allowed 12 hearts, above the game's real maximum of 10. Strict restore
 * still accepts those levels, and normalization clamps them to `MAX_HEART_LEVEL`.
 */
const LEGACY_MAX_HEART_LEVEL = 12;

const VersionSchema = pipe(number(), integer(), minValue(1));
const EnvelopeSchema = looseObject({ version: VersionSchema });

const StringListSchema = array(string());
const FiniteNumberSchema = pipe(number(), finite());

const VersionPartSchema = pipe(number(), safeInteger(), minValue(0));
const CreationVersionSchema = object({
  major: VersionPartSchema,
  minor: VersionPartSchema,
  patch: VersionPartSchema,
  pre: nullable(string()),
});
const SaveNumberSchema = pipe(string(), regex(/^\d+$/u));
const FarmIdentitySchema = object({
  creationVersion: nullable(CreationVersionSchema),
  saveNumber: nullable(SaveNumberSchema),
});
const SaveMetadataSchema = object({
  farmName: nullable(string()),
  identity: FarmIdentitySchema,
  importedAt: pipe(FiniteNumberSchema, minValue(0), maxValue(MAX_DATE_MS)),
  playerName: nullable(string()),
});
const LastImportSchema = nullable(SaveMetadataSchema);

const domainInteger = (max: number) => pipe(number(), integer(), minValue(0), maxValue(max));

const RetainedLevelSchema = pipe(FiniteNumberSchema, minValue(0));

/**
 * Strict levels keyed by ID. A known ID's level must be an integer in this build's domain; an
 * unknown ID's is a retained entry, kept as its own build stored it, so any finite non-negative
 * level is accepted. Hydration retains exactly that shape, so whatever it writes restores.
 */
const strictLevels = (knownIds: object, max: number) => {
  const knownLevel = domainInteger(max);
  return pipe(
    recordOf(string(), RetainedLevelSchema),
    check((levels) =>
      Object.entries(levels).every(
        ([id, level]) => !Object.hasOwn(knownIds, id) || is(knownLevel, level),
      ),
    ),
  );
};

/** A record whose entries failing `schema` are dropped rather than failing the whole record. */
const validEntries = <TOutput>(schema: GenericSchema<unknown, TOutput>) =>
  pipe(
    recordOf(string(), unknownValue()),
    transform((record) =>
      Object.fromEntries(
        Object.entries(record).filter((entry): entry is [string, TOutput] => is(schema, entry[1])),
      ),
    ),
  );

// Both policies require launch-era lists and accept absent lists added by later versions.
const OptionalStringListSchema = optional(StringListSchema);
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the map holds one schema per list field, picked by the same `required` flag as the type
const LIST_ENTRIES = Object.fromEntries(
  PROGRESS_LIST_FIELDS.map((field) => [
    field,
    "required" in PROGRESS_FIELD_SPECS[field] ? StringListSchema : OptionalStringListSchema,
  ]),
) as {
  [Field in ProgressListField]: (typeof PROGRESS_FIELD_SPECS)[Field] extends { required: true }
    ? typeof StringListSchema
    : typeof OptionalStringListSchema;
};

const ChildChoiceSchema = picklist(PROGRESS_FIELD_SPECS.childChoice.choices);
const QuestStateSchema = picklist(PROGRESS_FIELD_SPECS.questStates.choices);
const ReachedSeasonSchema = picklist(PROGRESS_FIELD_SPECS.reachedSeason.choices);
const RelationshipSchema = picklist(PROGRESS_FIELD_SPECS.villagerRelationships.choices);
type StoredProgressEntries = ObjectEntries & Record<ProgressField, ObjectEntries[string]>;

const PlaytimeSchema = pipe(FiniteNumberSchema, minValue(0));
const FactProvenanceSchema = object({
  obtainedSource: optional(picklist(PROVENANCE_SOURCES)),
  playtime: optional(PlaytimeSchema),
  source: picklist(PROVENANCE_SOURCES),
});
const ResolutionSchema = object({
  saveValue: custom<unknown>((value) => value !== undefined),
});

const ClockDaySchema = pipe(number(), integer(), minValue(1), maxValue(DAYS_PER_SEASON));

const STRICT_PROGRESS_ENTRIES = {
  ...LIST_ENTRIES,
  animalCosmetics: recordOf(string(), StringListSchema),
  animals: recordOf(string(), StringListSchema),
  breakUpsDisabled: optional(boolean()),
  childChoice: optional(ChildChoiceSchema),
  hasUpperFloor: optional(boolean()),
  heartLevels: optional(strictLevels(trackerData.villagers, LEGACY_MAX_HEART_LEVEL)),
  lastSavePlaytime: optional(PlaytimeSchema),
  lastSaveUnordered: optional(literal(true)),
  mineFloor: domainInteger(getMaxMineFloor()),
  provenance: optional(recordOf(string(), FactProvenanceSchema)),
  questStates: optional(recordOf(string(), QuestStateSchema)),
  reachedSeason: optional(ReachedSeasonSchema),
  renown: FiniteNumberSchema,
  resolutions: optional(recordOf(string(), ResolutionSchema)),
  skillLevels: optional(strictLevels(trackerData.skills, MAX_SKILL_LEVEL)),
  villagerRelationships: optional(recordOf(string(), RelationshipSchema)),
} satisfies StoredProgressEntries;

const StrictBlobSchema = object({
  lastImport: optional(LastImportSchema, null),
  progress: object(STRICT_PROGRESS_ENTRIES),
  version: VersionSchema,
  worldState: object({
    day: optional(ClockDaySchema),
    season: picklist(SEASONS),
    weather: picklist(WEATHERS),
  }),
});

const REPAIR_PROGRESS_ENTRIES = {
  ...LIST_ENTRIES,
  animalCosmetics: validEntries(StringListSchema),
  animals: validEntries(StringListSchema),
  breakUpsDisabled: fallback(optional(boolean()), undefined),
  childChoice: fallback(optional(ChildChoiceSchema), undefined),
  hasUpperFloor: fallback(optional(boolean()), undefined),
  heartLevels: optional(validEntries(FiniteNumberSchema)),
  lastSavePlaytime: fallback(optional(PlaytimeSchema), undefined),
  lastSaveUnordered: fallback(optional(literal(true)), undefined),
  mineFloor: fallback(FiniteNumberSchema, 0),
  // History is no reason to quarantine progress, so a malformed container is dropped whole.
  provenance: fallback(optional(validEntries(FactProvenanceSchema)), undefined),
  questStates: optional(validEntries(QuestStateSchema)),
  reachedSeason: fallback(optional(ReachedSeasonSchema), undefined),
  renown: fallback(FiniteNumberSchema, 0),
  resolutions: fallback(optional(validEntries(ResolutionSchema)), undefined),
  skillLevels: optional(validEntries(FiniteNumberSchema)),
  villagerRelationships: optional(validEntries(RelationshipSchema)),
} satisfies StoredProgressEntries;

const RepairClockSchema = object({
  day: fallback(optional(ClockDaySchema), undefined),
  season: fallback(picklist(SEASONS), "spring"),
  weather: fallback(picklist(WEATHERS), "calm"),
});

const RepairBlobSchema = object({
  lastImport: fallback(optional(LastImportSchema, null), null),
  // Only storage holds this section; the strict schema strips it, so no restore brings one in.
  local: fallback(optional(DeviceLocalSchema), undefined),
  progress: object(REPAIR_PROGRESS_ENTRIES),
  version: VersionSchema,
  worldState: RepairClockSchema,
});

/**
 * The persisted progress blob, also the JSON backup. Field names, the key, & the version are a
 * public contract (see `docs/app-architecture.md` §3); `user-state-golden.test.ts` pins them. A
 * shape change adds a migration rather than loosening a field.
 */
type SerializedState = InferInput<typeof StrictBlobSchema>;
type ValidatedBlob = InferOutput<typeof RepairBlobSchema>;

/** How strictly an ingress path treats a malformed value; see the module comment. */
type IngressPolicy = "repair" | "strict";

const SCHEMAS = {
  repair: RepairBlobSchema,
  strict: StrictBlobSchema,
} satisfies Record<IngressPolicy, GenericSchema<unknown, ValidatedBlob>>;

// ─── Reading ────────────────────────────────────────────────────────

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

const emptyProgressHistory = (): ProgressHistory => ({ provenance: {}, resolutions: {} });

interface LoadedProgress {
  history: ProgressHistory;
  lastImport: null | SaveImportMetadata;
  /** This device's own section; always empty from a backup. */
  local: DeviceLocalState;
  progress: ProgressState;
  retained: RetainedProgress;
  worldState: WorldState;
}

/** Why a document couldn't be read; unreadable stored data is quarantined. */
type UnreadableKind = "invalid-fields" | "malformed-json";

type ProgressReadResult =
  | { error: UnreadableKind; kind: "unreadable" }
  | { kind: "newer"; version: number }
  | { kind: "ok"; loaded: LoadedProgress };

const emptyRetainedProgress = (): RetainedProgress => ({
  animalCosmetics: {},
  animals: {},
  heartLevels: {},
  lists: {},
  questStates: {},
  skillLevels: {},
  villagerRelationships: {},
});

/**
 * Reads a stored blob or backup: parse, dispatch on its version, migrate it to this build's, then
 * validate under `policy` & normalize against tracker data. A version above this build's is
 * reported as `newer` rather than read, so a stale tab or old build never overwrites it.
 */
const readProgressBlob = (json: string, policy: IngressPolicy): ProgressReadResult => {
  const parsed = parseObject(json);
  if (!parsed) {
    return { error: "malformed-json", kind: "unreadable" };
  }
  const envelope = safeParse(EnvelopeSchema, parsed);
  if (!envelope.success) {
    return { error: "invalid-fields", kind: "unreadable" };
  }
  const { version } = envelope.output;
  return version > CURRENT_SERIALIZATION_VERSION
    ? { kind: "newer", version }
    : readMigrated(migrateDocument(envelope.output, version), policy);
};

const parseObject = (json: string): object | undefined => {
  try {
    const parsed: unknown = JSON.parse(json);
    return typeof parsed === "object" && parsed !== null ? parsed : undefined;
  } catch {
    return undefined;
  }
};

const readMigrated = (migrated: StoredDocument, policy: IngressPolicy): ProgressReadResult => {
  const blob = safeParse(SCHEMAS[policy], migrated);
  if (!blob.success) {
    return { error: "invalid-fields", kind: "unreadable" };
  }
  const loaded = normalizeBlob(blob.output);
  if (policy === "repair") {
    loaded.local = keepStoredKeyOrder(migrated.local, loaded.local);
  }
  return { kind: "ok", loaded };
};

/** Keep validated local values in storage order so a key reorder alone cannot trigger auto-save. */
const keepStoredKeyOrder = (
  stored: unknown,
  validated: Record<string, unknown>,
): Record<string, unknown> => {
  if (!isPlainObject(stored)) {
    return validated;
  }
  const keys = new Set([...Object.keys(stored), ...Object.keys(validated)]);
  return Object.fromEntries(
    [...keys]
      .filter((key) => Object.hasOwn(validated, key))
      .map((key) => {
        const value = validated[key];
        return [
          key,
          value !== stored[key] && isPlainObject(value)
            ? keepStoredKeyOrder(stored[key], value)
            : value,
        ];
      }),
  );
};

const QUEST_IDS = new Set(
  Object.values(trackerData.quests).flatMap((quests) => Object.keys(quests)),
);
const MUSEUM_ITEM_IDS = new Set(
  Object.values(trackerData.museum).flatMap((wing) =>
    Object.values(wing.sets).flatMap((set) => set.items),
  ),
);
const PERK_IDS = new Set<string>(trackedPerkIds(trackerData));

/** The almanac entry that lists an item, looked up by any string storage holds. */
const CANONICAL_ALMANAC_IDS: ReadonlyMap<string, ItemId> = trackerIndex.memberToCanonicalAlmanacId;

type KnownIds = object | ReadonlySet<string>;

const LIST_KNOWN_IDS: Record<Exclude<ProgressListField, "almanac">, KnownIds> = {
  almanacRecipes: trackerData.recipes,
  cosmetics: trackerData.cosmetics,
  mountAppearances: trackerData.mount.appearances,
  museum: MUSEUM_ITEM_IDS,
  petCosmetics: trackerData.pets.cosmetics,
  petSkins: trackerData.pets.skins,
  spells: trackerData.mines.spells,
  unlockedPerks: PERK_IDS,
};

const hasKnownId = (knownIds: KnownIds, id: string): boolean =>
  knownIds instanceof Set ? knownIds.has(id) : Object.hasOwn(knownIds, id);

/** Splits `ids` into a reactive set of known IDs & a list of the unknown ones. */
const splitIds = <Id extends string>(
  ids: readonly string[],
  isKnown: (id: string) => boolean,
): { known: Set<Id>; unknown: string[] } => {
  const known = new SvelteSet<Id>();
  const unknown: string[] = [];
  for (const id of ids) {
    if (isKnown(id)) {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- isKnown has just found the ID in this build's data for the field
      known.add(id as Id);
    } else {
      unknown.push(id);
    }
  }
  return { known, unknown };
};

/** Splits a record by key, keeping only entries `keep` accepts on either side. */
const splitRecord = <Value>(
  record: Partial<Record<string, Value>>,
  knownIds: KnownIds,
  keep: (value: Value) => boolean,
): { known: Record<string, Value>; unknown: Record<string, Value> } => {
  const known: Record<string, Value> = {};
  const unknown: Record<string, Value> = {};
  const splitEntry = (id: string, value: Exclude<Value, undefined>): void => {
    if (!keep(value)) {
      return;
    }
    if (hasKnownId(knownIds, id)) {
      known[id] = value;
    } else {
      unknown[id] = value;
    }
  };
  for (const [id, value] of recordEntries(record)) {
    splitEntry(id, value);
  }
  return { known, unknown };
};

/**
 * Splits levels by ID, clamping known levels to this build's domain. An unknown ID's level is kept
 * as stored, since the build that knows the ID may allow a higher maximum.
 */
const splitLevels = (
  record: Partial<Record<string, number>> | undefined,
  knownIds: KnownIds,
  max: number,
): { known: Record<string, number>; unknown: Record<string, number> } => {
  const { known, unknown } = splitRecord(record ?? {}, knownIds, (level) => level > 0);
  const clamped = Object.fromEntries(
    Object.entries(known).map(([id, level]) => [id, clampLevel(level, max)]),
  );
  return { known: filterPositive(clamped), unknown };
};

const filterPositive = (record: Record<string, number>): Record<string, number> =>
  Object.fromEntries(Object.entries(record).filter(([, level]) => level > 0));

const splitAnimalIds = <Id extends string>(
  record: Record<string, string[]>,
  knownIdsFor: (animalId: AnimalId) => KnownIds,
): { known: Partial<Record<AnimalId, Set<Id>>>; unknown: Record<string, string[]> } => {
  const known: Partial<Record<AnimalId, Set<Id>>> = {};
  const unknown: Record<string, string[]> = {};
  const splitAnimal = (animalId: string, ids: string[]): void => {
    if (!hasKey(trackerData.animals, animalId)) {
      unknown[animalId] = ids;
      return;
    }
    const knownIds = knownIdsFor(animalId);
    const split = splitIds<Id>(ids, (id) => hasKnownId(knownIds, id));
    known[animalId] = split.known;
    if (split.unknown.length > 0) {
      unknown[animalId] = split.unknown;
    }
  };
  for (const [animalId, ids] of Object.entries(record)) {
    splitAnimal(animalId, ids);
  }
  return { known, unknown };
};

type StoredProgress = ValidatedBlob["progress"];

/** Splits every ID list into the IDs this build knows & the ones it only keeps. */
const splitLists = (stored: StoredProgress) => {
  const unknown: RetainedProgress["lists"] = {};
  const known = recordFromKeys(PROGRESS_LIST_FIELDS, (field) => {
    const isKnown =
      field === "almanac"
        ? (id: string) => CANONICAL_ALMANAC_IDS.has(id)
        : (id: string) => hasKnownId(LIST_KNOWN_IDS[field], id);
    const split = splitIds(stored[field] ?? [], isKnown);
    if (split.unknown.length > 0) {
      unknown[field] = split.unknown;
    }
    return split.known;
  });
  return { known, unknown };
};

/** A historical almanac ID that belongs to a merged entry is stored under its canonical ID. */
const canonicalAlmanac = (ids: Iterable<string>): SvelteSet<ItemId> => {
  const almanac = new SvelteSet<ItemId>();
  for (const id of ids) {
    const canonical = CANONICAL_ALMANAC_IDS.get(id);
    if (canonical !== undefined) {
      almanac.add(canonical);
    }
  }
  return almanac;
};

const splitQuestStates = (stored: StoredProgress) =>
  splitRecord(
    stored.questStates ?? {},
    QUEST_IDS,
    (state) => state !== PROGRESS_FIELD_SPECS.questStates.default,
  );

const splitRelationships = (stored: StoredProgress) =>
  splitRecord(
    stored.villagerRelationships ?? {},
    trackerData.villagers,
    (relationship) => relationship !== PROGRESS_FIELD_SPECS.villagerRelationships.default,
  );

/** Splits each stored record into what this build knows & what it only keeps. */
const splitStoredProgress = (stored: StoredProgress) => {
  const lists = splitLists(stored);
  const animals = splitAnimalIds<AnimalVariantId>(
    stored.animals,
    (animalId) => new Set(trackerData.animals[animalId].variantTiers.flatMap(recordKeys)),
  );
  const animalCosmetics = splitAnimalIds<CosmeticId>(
    stored.animalCosmetics,
    (animalId) => trackerData.animals[animalId].cosmetics,
  );
  const heartLevels = splitLevels(stored.heartLevels, trackerData.villagers, MAX_HEART_LEVEL);
  const skillLevels = splitLevels(stored.skillLevels, trackerData.skills, MAX_SKILL_LEVEL);
  const questStates = splitQuestStates(stored);
  const relationships = splitRelationships(stored);
  const retained: RetainedProgress = {
    animalCosmetics: animalCosmetics.unknown,
    animals: animals.unknown,
    heartLevels: heartLevels.unknown,
    lists: lists.unknown,
    questStates: questStates.unknown,
    skillLevels: skillLevels.unknown,
    villagerRelationships: relationships.unknown,
  };
  return {
    known: {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- splitIds kept only the IDs this build knows for each field
      ...(lists.known as Pick<ProgressState, ProgressListField>),
      almanac: canonicalAlmanac(lists.known.almanac),
      animalCosmetics: animalCosmetics.known,
      animals: animals.known,
      heartLevels: heartLevels.known,
      questStates: questStates.known,
      skillLevels: skillLevels.known,
      villagerRelationships: relationships.known as Partial<
        Record<VillagerId, VillagerRelationship>
      >,
    },
    retained,
  };
};

const storedHistory = (stored: StoredProgress): ProgressHistory => {
  const history: ProgressHistory = {
    provenance: withCanonicalAlmanacKeys(stored.provenance ?? {}),
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- parsed from JSON, so every saveValue is a JsonValue
    resolutions: withCanonicalAlmanacKeys((stored.resolutions ?? {}) as ResolutionRecord),
  };
  if (stored.lastSavePlaytime !== undefined) {
    history.lastSavePlaytime = stored.lastSavePlaytime;
  }
  if (stored.lastSaveUnordered) {
    history.lastSaveUnordered = true;
  }
  return history;
};

/** Applies the engagement cascade. A relationship it changes is recorded as inferred. */
const cascadeRelationships = (
  relationships: Partial<Record<VillagerId, VillagerRelationship>>,
  breakUpsDisabled: boolean,
  history: ProgressHistory,
): void => {
  const beforeCascade = { ...relationships };
  applyEngagementCascade(relationships, breakUpsDisabled);
  const changed = recordEntries(relationships).filter(
    ([id, relationship]) => beforeCascade[id] !== relationship,
  );
  const playtime = editPlaytime(history);
  for (const [id] of changed) {
    history.provenance[factKey("villagerRelationships", id)] =
      playtime === undefined ? { source: "inferred" } : { playtime, source: "inferred" };
  }
};

const normalizeBlob = ({
  lastImport,
  local,
  progress: stored,
  worldState,
}: ValidatedBlob): LoadedProgress => {
  const { known, retained } = splitStoredProgress(stored);
  const history = storedHistory(stored);
  const breakUpsDisabled = stored.breakUpsDisabled ?? false;
  cascadeRelationships(known.villagerRelationships, breakUpsDisabled, history);
  const progress: ProgressState = {
    ...known,
    breakUpsDisabled,
    childChoice: stored.childChoice ?? PROGRESS_FIELD_SPECS.childChoice.default,
    hasUpperFloor: stored.hasUpperFloor ?? false,
    mineFloor: clampMineFloor(stored.mineFloor),
    reachedSeason: stored.reachedSeason ?? PROGRESS_FIELD_SPECS.reachedSeason.default,
    renown: clampRenownLevel(stored.renown),
  };
  backfillAnimalMaps(progress);
  return {
    history,
    lastImport,
    local: local ?? {},
    progress,
    retained,
    worldState: { ...worldState },
  };
};

const canonicalKey = (key: string): string => {
  const id = key.startsWith("almanac/") ? key.slice("almanac/".length) : undefined;
  const canonical = id === undefined ? undefined : CANONICAL_ALMANAC_IDS.get(id);
  return canonical === undefined ? key : factKey("almanac", canonical);
};

/**
 * Rekeys history for a historical almanac ID under its canonical entry, as hydration stores the
 * fact itself, since a later build may merge an ID with no storage migration. When several land on
 * one key, an entry already under the canonical key wins, then the first member in key order.
 */
const withCanonicalAlmanacKeys = <Value>(
  record: Readonly<Record<string, Value>>,
): Record<string, Value> => {
  const sorted = Object.entries(record).toSorted(([left], [right]) =>
    left.localeCompare(right, "en"),
  );
  const rekeyed = Object.fromEntries(sorted.filter(([key]) => canonicalKey(key) === key));
  for (const [key, value] of sorted) {
    const canonical = canonicalKey(key);
    if (!Object.hasOwn(rekeyed, canonical)) {
      rekeyed[canonical] = value;
    }
  }
  return rekeyed;
};

/**
 * Ensures every animal in trackerData has an entry in both the animals and animalCosmetics
 * records. Deserialized or merged state may predate newly added animals; this backfills empty sets
 * so downstream code can access maps without guarding missing keys.
 */
const backfillAnimalMaps = (progress: ProgressState): void => {
  for (const animalId of recordKeys(trackerData.animals)) {
    progress.animals[animalId] ??= new SvelteSet<AnimalVariantId>();
    progress.animalCosmetics[animalId] ??= new SvelteSet<CosmeticId>();
  }
};

// ─── Writing ────────────────────────────────────────────────────────

const sortedUnion = (known: Iterable<string>, retained: readonly string[] = []): string[] =>
  [...new Set([...known, ...retained])].toSorted();

/** Known entries that pass `keep`, then retained entries under keys the known side lacks. */
const mergeRecord = <Value>(
  known: Partial<Record<string, Value>>,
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
  history: Readonly<ProgressHistory>;
  /** The last manual import; absent writes `null`. */
  lastImport?: DeepReadonly<null | SaveImportMetadata>;
  progress: DeepReadonly<ProgressState>;
  retained: DeepReadonly<RetainedProgress>;
  worldState: Readonly<WorldState>;
}

/**
 * The stored form: the backup plus this device's `local` section, which only storage holds. An
 * empty section is left out, so storage stays byte-identical to a backup until sync fills it.
 */
const serializeStoredProgress = (
  snapshot: ProgressSnapshot,
  local: DeepReadonly<DeviceLocalState>,
): string => {
  const backup = serializedState(snapshot);
  const present = Object.values(local).some((value) => value !== undefined);
  return JSON.stringify(present ? { local, ...backup } : backup);
};

/** The outgoing farm's progress, kept in this device's `local` section when sync switches farms. */
interface FarmSwitchBackup {
  /** A backup of the outgoing farm, restorable as is. It never holds a `local` section itself. */
  backup: SerializedState;
  farmName: null | string;
  /** When the switch happened, in Unix milliseconds. */
  savedAt: number;
}

interface FarmSwitchMetadata {
  local: DeepReadonly<DeviceLocalState>;
  savedAt?: number;
}

/**
 * The stored form of a farm switch: the new farm's progress, with the outgoing farm's backup in
 * this device's `local` section, so one write lands both or neither. The backup replaces any
 * earlier one rather than nesting it. `null` when the backup wouldn't restore, so the switch must
 * not happen.
 */
const serializeFarmSwitch = (
  next: ProgressSnapshot,
  outgoing: ProgressSnapshot,
  { local, savedAt = Date.now() }: FarmSwitchMetadata,
): null | string => {
  const backup = serializedState(outgoing);
  if (readProgressBlob(JSON.stringify(backup), "strict").kind !== "ok") {
    return null;
  }
  const farmSwitchBackup: FarmSwitchBackup = {
    backup,
    farmName: outgoing.lastImport?.farmName ?? null,
    savedAt,
  };
  return serializeStoredProgress(next, { ...local, farmSwitchBackup });
};

const FarmSwitchBackupSchema = object({
  backup: looseObject({ version: VersionSchema }),
  farmName: nullable(string()),
  savedAt: FiniteNumberSchema,
});

/**
 * The farm-switch backup in a `local` section, or `undefined` when it holds none it can offer. A
 * backup from a newer build still reads here; restoring it reports that it can't be restored.
 */
const readFarmSwitchBackup = (
  local: DeepReadonly<DeviceLocalState>,
): FarmSwitchBackup | undefined => {
  const parsed = safeParse(FarmSwitchBackupSchema, local.farmSwitchBackup);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- restoring the backup runs the strict reader, which checks everything past its version
  return parsed.success ? (parsed.output as unknown as FarmSwitchBackup) : undefined;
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
      season: worldState.season,
      weather: worldState.weather,
    },
  };
};

export {
  backfillAnimalMaps,
  createDefaultWorldState,
  emptyProgressHistory,
  emptyRetainedProgress,
  migrateDocument,
  MIGRATIONS,
  readFarmSwitchBackup,
  readProgressBlob,
  serializeFarmSwitch,
  serializeProgress,
  serializeStoredProgress,
  withoutDeviceLocal,
};
export type {
  FarmSwitchBackup,
  IngressPolicy,
  LoadedProgress,
  Migration,
  ProgressReadResult,
  ProgressSnapshot,
  RetainedProgress,
  SerializedState,
  StoredDocument,
  UnreadableKind,
  WorldState,
};
