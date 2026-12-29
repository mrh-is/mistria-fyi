import type { JsonValue } from "#lib/types/tracker-data.js";
import type { ProgressState } from "#lib/types/user-progress.js";
import type { Mutable } from "#lib/utils/mutable.js";
/**
 * Where each progress fact came from & when, so applying a save can tell a fact the player set by
 * hand from one an earlier save or an inference set. Pure: the store records it.
 *
 * A fact is one tickable or settable entry: an almanac item, a villager's heart level, the mine
 * floor. Ticks & unticks both record provenance, so an untick the player made is remembered too.
 */
import { recordEntries } from "#lib/utils/record.js";

import { PROGRESS_FIELDS, PROGRESS_FIELD_SPECS, valueOfShape } from "./progress-fields.js";
import type { FieldSpec } from "./progress-fields.js";

/**
 * - `manual`: the player set it.
 * - `inferred`: the app set it as a consequence (recorded prerequisites, a quest's recipe rewards,
 *   default unlocks, a marriage cascade).
 * - `save`: an applied save set it.
 * - `unknown`: a stored fact whose original source is unavailable.
 */
const PROVENANCE_SOURCES = ["inferred", "manual", "save", "unknown"] as const;
type ProvenanceSource = (typeof PROVENANCE_SOURCES)[number];

interface FactProvenance {
  /**
   * On a completed quest, where its obtained moment came from, when that differs from `source`.
   * Absent when both moments share a source, and on quests completed before this was recorded.
   */
  readonly obtainedSource?: ProvenanceSource;
  /**
   * The `playtime` of the last applied save when the fact was recorded: a save's own playtime for
   * `save`, or the playtime an edit came after. Absent before any save was applied, and for a save
   * whose playtime couldn't be read.
   */
  readonly playtime?: number;
  readonly source: ProvenanceSource;
}

/** Provenance keyed by {@link factKey}. */
type ProvenanceRecord = Readonly<Record<string, FactProvenance>>;

/**
 * A “keep mine” for one fact: the save's value the player declined. It holds until a save
 * reports a different value, and a manual edit of the fact clears it.
 */
interface Resolution {
  readonly saveValue: JsonValue;
}

/** Resolutions keyed by {@link factKey}. */
type ResolutionRecord = Readonly<Record<string, Resolution>>;

/**
 * Where each fact came from & which save diffs the player resolved; carried by backups. Keyed by
 * `factKey`, including facts whose IDs this build doesn't know, so nothing here is dropped.
 */
interface ProgressHistory {
  /** The `playtime` of the last applied save, if any. */
  readonly lastSavePlaytime?: number;
  /**
   * The last applied save's `playtime` couldn't be read, so `lastSavePlaytime` is only the ordering
   * baseline: edits made since record no playtime.
   */
  readonly lastSaveUnordered?: true;
  readonly provenance: ProvenanceRecord;
  readonly resolutions: ResolutionRecord;
}

/** The playtime an edit records: the last applied save's, or none if it couldn't be read. */
const editPlaytime = (history: Readonly<ProgressHistory>): number | undefined =>
  history.lastSaveUnordered ? undefined : history.lastSavePlaytime;

/**
 * The key for one fact: its `ProgressState` field, then the IDs that locate it within the field
 * (`almanac/turnip`, `animals/chicken/red`, `mineFloor`). Game IDs never contain `/`.
 */
const factKey = (field: string, ...ids: readonly string[]): string => [field, ...ids].join("/");

/** The `ProgressState` field a {@link factKey} belongs to. */
const factFieldOf = (key: string): string => key.split("/", 1)[0];

/**
 * Every non-default fact in `progress`, as its {@link factKey} & a comparable value. A fact absent
 * here is at its default: unticked, level zero, quest `none`, relationship `undecided`.
 */
const progressFacts = (progress: Partial<ProgressState>): Map<string, string> => {
  const facts = new Map<string, string>();
  for (const field of PROGRESS_FIELDS) {
    const value = progress[field];
    if (value !== undefined) {
      const spec = PROGRESS_FIELD_SPECS[field];
      addFactsByShape(spec.shape, spec, { facts, field, progress, value });
    }
  }
  return facts;
};

interface FactCollection {
  readonly facts: Mutable<Map<string, string>>;
  readonly field: keyof ProgressState;
  readonly progress: Partial<ProgressState>;
  readonly value: ProgressState[keyof ProgressState];
}

type SpecsByShape = {
  readonly [Shape in FieldSpec["shape"]]: Extract<
    (typeof PROGRESS_FIELD_SPECS)[keyof ProgressState],
    { shape: Shape }
  >;
};

const addFactsByShape = <Shape extends keyof SpecsByShape>(
  shape: Shape,
  spec: SpecsByShape[Shape],
  collection: FactCollection,
): void => {
  factCollectors[shape](collection, spec);
};

const factCollectors: {
  [Shape in keyof SpecsByShape]: (collection: FactCollection, spec: SpecsByShape[Shape]) => void;
} = {
  "animal-lists": ({ facts, field, progress }) => {
    for (const [animalId, ids] of recordEntries(valueOfShape(progress, field, "animal-lists"))) {
      for (const id of ids) {
        facts.set(factKey(field, animalId, id), "1");
      }
    }
  },
  choice: ({ facts, field, progress, value }, spec) => {
    if (value !== spec.default) {
      facts.set(field, valueOfShape(progress, field, "choice"));
    }
  },
  choices: ({ facts, field, progress }, spec) => {
    for (const [id, choice] of recordEntries(valueOfShape(progress, field, "choices"))) {
      if (choice !== spec.default) {
        facts.set(factKey(field, id), choice);
      }
    }
  },
  flag: ({ facts, field, progress }) => {
    if (valueOfShape(progress, field, "flag")) {
      facts.set(field, "1");
    }
  },
  level: ({ facts, field, value }) => {
    if (typeof value === "number" && value > 0) {
      facts.set(field, String(value));
    }
  },
  levels: ({ facts, field, progress }) => {
    for (const [id, level] of recordEntries(valueOfShape(progress, field, "levels"))) {
      if (typeof level === "number" && level > 0) {
        facts.set(factKey(field, id), String(level));
      }
    }
  },
  list: ({ facts, field, progress }) => {
    for (const id of valueOfShape(progress, field, "list")) {
      facts.set(factKey(field, id), "1");
    }
  },
};

/** The keys of facts whose value differs between two {@link progressFacts} snapshots. */
const changedFacts = (
  before: ReadonlyMap<string, string>,
  after: ReadonlyMap<string, string>,
): string[] => {
  const changed = [...after]
    .filter(([key, value]) => before.get(key) !== value)
    .map(([key]) => key);
  for (const key of before.keys()) {
    if (!after.has(key)) {
      changed.push(key);
    }
  }
  return changed;
};

interface FactChange {
  readonly after: string | undefined;
  readonly before: string | undefined;
}

/**
 * The `obtainedSource` a fact records as `source` changes its value: the previous source, when this
 * change finishes a quest that source had obtained. A quest with no record counts as `unknown`, as
 * its mark does. A save finishing a quest replaces a guessed obtained moment, so it records none.
 * Only quest facts hold these values.
 */
const obtainedSourceOf = (
  previous: FactProvenance | undefined,
  source: ProvenanceSource,
  { after, before }: FactChange,
): ProvenanceSource | undefined => {
  if (before !== "obtained" || after !== "completed") {
    return undefined;
  }
  const obtainedSource = previous?.source ?? "unknown";
  if (source === "save" && isGuess(obtainedSource)) {
    return undefined;
  }
  return obtainedSource === source ? undefined : obtainedSource;
};

/** Whether `source` is the app guessing, which a save replaces. `manual` is the player's own. */
const isGuess = (source: ProvenanceSource): boolean =>
  source === "inferred" || source === "unknown";

/** Whether a save agreeing with this fact would replace a guess in its record. */
const holdsGuess = ({ obtainedSource, source }: FactProvenance): boolean =>
  isGuess(source) || (obtainedSource !== undefined && isGuess(obtainedSource));

/**
 * A fact's record once a save with `playtime` agrees with its value: each guessed moment becomes
 * the save's, and a `manual` moment stays, so a pen slash under a stamped X is permanent. Only a
 * promoted fact takes the save's playtime, so sync still orders a manual edit by its own.
 */
const confirmedBySave = (record: FactProvenance, playtime: number | undefined): FactProvenance => {
  const promoted = isGuess(record.source);
  const source = promoted ? "save" : record.source;
  const obtainedSource =
    record.obtainedSource !== undefined && isGuess(record.obtainedSource)
      ? "save"
      : record.obtainedSource;
  const kept = promoted ? playtime : record.playtime;
  return {
    ...(obtainedSource === undefined || obtainedSource === source ? {} : { obtainedSource }),
    ...(kept === undefined ? {} : { playtime: kept }),
    source,
  };
};

/** Whether a “keep mine” still applies to a save that now reports `saveValue` for the fact. */
const resolutionHolds = (resolution: Resolution | undefined, saveValue: JsonValue): boolean =>
  resolution !== undefined && canonicalJson(resolution.saveValue) === canonicalJson(saveValue);

/** JSON with object keys sorted, so equal values compare equal regardless of key order. */
const canonicalJson = (value: JsonValue): string =>
  JSON.stringify(value, (_key, entry: unknown) =>
    entry !== null && typeof entry === "object" && !Array.isArray(entry)
      ? Object.fromEntries(
          Object.entries(entry).toSorted(([left], [right]) => left.localeCompare(right, "en")),
        )
      : entry,
  );

export {
  changedFacts,
  confirmedBySave,
  editPlaytime,
  factFieldOf,
  factKey,
  holdsGuess,
  obtainedSourceOf,
  progressFacts,
  PROVENANCE_SOURCES,
  resolutionHolds,
};
export type {
  FactChange,
  FactProvenance,
  ProgressHistory,
  ProvenanceRecord,
  ProvenanceSource,
  Resolution,
  ResolutionRecord,
};
