import type { MergeCounts, MergeResult, ProgressState } from "#lib/types/user-progress.js";
import type { Mutable } from "#lib/utils/mutable.js";
import { getOrCreate, hasKey } from "#lib/utils/record.js";

import { emptyMergeCounts } from "./domain-primitives.js";
import { mergeHousehold } from "./household-merge.js";
import { PROGRESS_FIELD_SPECS, valueOfShape } from "./progress-fields.js";
import type { FieldSpec, ProgressField } from "./progress-fields.js";
import {
  changedFacts,
  confirmedBySave,
  factFieldOf,
  holdsGuess,
  obtainedSourceOf,
  progressFacts,
} from "./provenance.js";
import type {
  FactChange,
  FactProvenance,
  ProgressHistory,
  ProvenanceSource,
} from "./provenance.js";

/** A fact value's place in its field's order; `undefined` is the default. */
const factRank = (field: ProgressField, value: string | undefined): number => {
  const spec: FieldSpec = PROGRESS_FIELD_SPECS[field];
  if (spec.shape === "level" || spec.shape === "levels") {
    return Number(value ?? 0);
  }
  if ((spec.shape === "choice" || spec.shape === "choices") && spec.rank) {
    return spec.rank(value ?? spec.default);
  }
  return Number(value !== undefined);
};

/** Sets one fact to a `progressFacts` value, or to its default for `undefined`. */
const writeFact = (
  progress: Mutable<ProgressState>,
  key: string,
  value: string | undefined,
): void => {
  const parts: readonly (string | undefined)[] = key.split("/");
  const [field = "", id = "", member = ""] = parts;
  if (!hasKey(PROGRESS_FIELD_SPECS, field)) {
    return;
  }
  const spec = PROGRESS_FIELD_SPECS[field];
  writeByShape(spec.shape, spec, { field, id, member, progress, value });
};

interface FactWrite {
  readonly field: ProgressField;
  readonly id: string;
  readonly member: string;
  readonly progress: Mutable<ProgressState>;
  readonly value: string | undefined;
}

const updateFactSet = (ids: Mutable<Set<string>>, id: string, value: string | undefined): void => {
  if (value === undefined) {
    ids.delete(id);
  } else {
    ids.add(id);
  }
};

// The field spec describes the matching value's shape for this dynamic key.
const fieldValues = (progress: Mutable<ProgressState>): Record<ProgressField, unknown> => progress;

type SpecsByShape = {
  readonly [Shape in FieldSpec["shape"]]: Extract<
    (typeof PROGRESS_FIELD_SPECS)[ProgressField],
    { shape: Shape }
  >;
};

const writeByShape = <Shape extends keyof SpecsByShape>(
  shape: Shape,
  spec: SpecsByShape[Shape],
  write: FactWrite,
): void => {
  factWriters[shape](write, spec);
};

const factWriters: {
  [Shape in keyof SpecsByShape]: (write: FactWrite, spec: SpecsByShape[Shape]) => void;
} = {
  "animal-lists": ({ field, id, member, progress, value }) => {
    const byAnimal = valueOfShape(progress, field, "animal-lists");
    const ids = getOrCreate(byAnimal, id, () => new Set<string>());
    updateFactSet(ids, member, value);
  },
  choice: ({ field, progress, value }, spec) => {
    fieldValues(progress)[field] = value ?? spec.default;
  },
  choices: ({ field, id, progress, value }, spec) => {
    const choices = valueOfShape(progress, field, "choices");
    if (value === undefined && "removeDefault" in spec) {
      fieldValues(progress)[field] = Object.fromEntries(
        Object.entries(choices).filter(([entry]) => entry !== id),
      );
    } else {
      choices[id] = value ?? spec.default;
    }
  },
  flag: ({ field, progress, value }) => {
    fieldValues(progress)[field] = value !== undefined;
  },
  level: ({ field, progress, value }) => {
    fieldValues(progress)[field] = Number(value ?? 0);
  },
  levels: ({ field, id, progress, value }) => {
    valueOfShape(progress, field, "levels")[id] = Number(value ?? 0);
  },
  list: ({ field, id, progress, value }) => {
    updateFactSet(valueOfShape(progress, field, "list"), id, value);
  },
};

const appliedFact = (
  previous: FactProvenance | undefined,
  source: ProvenanceSource,
  { after, before, playtime }: FactChange & Readonly<{ playtime: number | undefined }>,
): FactProvenance => {
  const obtainedSource = obtainedSourceOf(previous, source, { after, before });
  return {
    ...(obtainedSource === undefined ? {} : { obtainedSource }),
    ...(playtime === undefined ? {} : { playtime }),
    source,
  };
};

const recordSavePlaytime = (
  history: Mutable<ProgressHistory>,
  playtime: number | undefined,
): void => {
  if (playtime === undefined) {
    history.lastSaveUnordered = true;
  } else {
    history.lastSavePlaytime = playtime;
    delete history.lastSaveUnordered;
  }
};

const isHouseholdField = (field: ProgressField): boolean => {
  const spec: FieldSpec = PROGRESS_FIELD_SPECS[field];
  return spec.household === true;
};

/** The additive policy, used for the import preview and again when reconciling storage. */
const mergeProgress = (
  progress: Mutable<ProgressState>,
  imported: Partial<ProgressState>,
): MergeResult => {
  const counts = emptyMergeCounts();
  const before = progressFacts(progress);
  const mergeFact = (key: string, raw: string): void => {
    const field = factFieldOf(key);
    if (!hasKey(PROGRESS_FIELD_SPECS, field) || isHouseholdField(field)) {
      return;
    }
    const spec: FieldSpec = PROGRESS_FIELD_SPECS[field];
    const value = "clamp" in spec ? String(spec.clamp(Number(raw))) : raw;
    const increase = factRank(field, value) - factRank(field, before.get(key));
    if (!(increase > 0)) {
      return;
    }
    writeFact(progress, key, value);
    incrementMergeCount(counts, field, increase);
  };
  for (const [key, raw] of progressFacts(imported)) {
    mergeFact(key, raw);
  }

  return mergeProgressHousehold(progress, imported, counts);
};

const incrementMergeCount = (
  counts: Mutable<MergeCounts>,
  field: ProgressField,
  increase: number,
): void => {
  const spec: FieldSpec = PROGRESS_FIELD_SPECS[field];
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- ProgressFieldSpecs requires `mergeCount` on any field that isn't itself a count
  const count = spec.mergeCount ?? (field as keyof MergeCounts);
  counts[count] += spec.shape === "level" ? increase : 1;
};

const mergeProgressHousehold = (
  progress: Mutable<ProgressState>,
  imported: Partial<ProgressState>,
  counts: MergeCounts,
): MergeResult => {
  const household = mergeHousehold(progress, imported);
  progress.villagerRelationships = household.villagerRelationships;
  progress.breakUpsDisabled = household.breakUpsDisabled;
  progress.childChoice = household.childChoice;
  return { conflicts: household.conflicts, counts: { ...counts, ...household.counts } };
};

/** Apply a save additively, stamping changed facts & facts that confirm a guess. */
const applyAdditiveSave = (
  {
    history,
    progress,
  }: Readonly<{ history: Mutable<ProgressHistory>; progress: Mutable<ProgressState> }>,
  imported: Partial<ProgressState>,
  playtime: number | undefined,
): MergeResult => {
  recordSavePlaytime(history, playtime);
  const before = progressFacts(progress);
  const result = mergeProgress(progress, imported);
  const after = progressFacts(progress);
  for (const key of changedFacts(before, after)) {
    history.provenance[key] = appliedFact(history.provenance[key], "save", {
      after: after.get(key),
      before: before.get(key),
      playtime,
    });
  }
  confirmImportedGuesses(history, { after, imported }, playtime);
  return result;
};

const confirmImportedGuesses = (
  history: Mutable<ProgressHistory>,
  {
    after,
    imported,
  }: Readonly<{ after: ReadonlyMap<string, string>; imported: Partial<ProgressState> }>,
  playtime: number | undefined,
): void => {
  for (const [key, value] of progressFacts(imported)) {
    const record = Object.hasOwn(history.provenance, key) ? history.provenance[key] : undefined;
    if (record && holdsGuess(record) && after.get(key) === value) {
      history.provenance[key] = confirmedBySave(record, playtime);
    }
  }
};

export { appliedFact, applyAdditiveSave, factRank, mergeProgress, recordSavePlaytime, writeFact };
