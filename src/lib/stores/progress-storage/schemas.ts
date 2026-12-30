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
  string,
  transform,
  unknown as unknownValue,
} from "valibot";
import type { GenericSchema, InferInput, InferOutput, ObjectEntries } from "valibot";

import { trackerData } from "#lib/data/index.js";
import { DAYS_PER_SEASON } from "#lib/engine/game-calendar.js";
import { PROGRESS_FIELD_SPECS, PROGRESS_LIST_FIELDS } from "#lib/engine/progress-fields.js";
import type { ProgressField, ProgressListField } from "#lib/engine/progress-fields.js";
import { MAX_SKILL_LEVEL, getMaxMineFloor } from "#lib/engine/progress.js";
import { PROVENANCE_SOURCES } from "#lib/engine/provenance.js";
import { DeviceLocalSchema } from "#lib/sync/lane-state.js";
import { SEASONS, WEATHERS } from "#lib/types/tracker-data.js";
import type { DeepReadonly } from "#lib/utils/deep-readonly.js";

/** The latest time a `Date` can hold. */
const MAX_DATE_MS = 8_640_000_000_000_000;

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

type StoredProgressEntries = ObjectEntries & Readonly<Record<ProgressField, ObjectEntries[string]>>;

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
const ClockYearSchema = pipe(number(), safeInteger(), minValue(1));
const SavedDateSchema = object({
  day: ClockDaySchema,
  season: picklist(SEASONS),
  year: ClockYearSchema,
});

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
    saveDate: optional(SavedDateSchema),
    season: picklist(SEASONS),
    weather: picklist(WEATHERS),
    year: optional(ClockYearSchema),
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
  saveDate: fallback(optional(SavedDateSchema), undefined),
  season: fallback(picklist(SEASONS), "spring"),
  weather: fallback(picklist(WEATHERS), "calm"),
  year: fallback(optional(ClockYearSchema), undefined),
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

type ValidatedBlob = DeepReadonly<InferOutput<typeof RepairBlobSchema>>;

/** How strictly an ingress path treats a malformed value; see `../progress-storage.ts`. */
type IngressPolicy = "repair" | "strict";

const SCHEMAS = {
  repair: RepairBlobSchema,
  strict: StrictBlobSchema,
} satisfies Record<IngressPolicy, GenericSchema<unknown, ValidatedBlob>>;

export { EnvelopeSchema, FiniteNumberSchema, RepairBlobSchema, SCHEMAS, VersionSchema };
export type { IngressPolicy, SerializedState, ValidatedBlob };
