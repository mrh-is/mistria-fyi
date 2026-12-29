import { SEASONS, VILLAGER_RELATIONSHIPS } from "#lib/types/tracker-data.js";
import type { Season, VillagerRelationship } from "#lib/types/tracker-data.js";
import { CHILD_CHOICES, QUEST_STATES } from "#lib/types/user-progress.js";
import type { MergeCounts, ProgressState, QuestState } from "#lib/types/user-progress.js";
import type { Mutable } from "#lib/utils/mutable.js";
import { recordKeys } from "#lib/utils/record.js";

import { questStateRank, seasonOrdinal } from "./domain-primitives.js";
import { relationshipRank } from "./household-merge.js";
import {
  MAX_HEART_LEVEL,
  MAX_SKILL_LEVEL,
  clampLevel,
  clampMineFloor,
  clampRenownLevel,
} from "./progress.js";

type ProgressField = keyof ProgressState;

/** What a field of each shape holds, with its IDs & choices widened to strings. */
interface ShapeValues {
  readonly "animal-lists": Readonly<Record<string, ReadonlySet<string>>>;
  readonly choice: string;
  readonly choices: Readonly<Record<string, string>>;
  readonly flag: boolean;
  readonly level: number;
  readonly levels: Readonly<Record<string, number>>;
  readonly list: ReadonlySet<string>;
}

type FactKind = "level" | "quest" | "tick";

interface ChoiceSpec {
  readonly choices: readonly string[];
  readonly default: string;
  readonly factKind: FactKind;
  readonly rank?: (value: string) => number;
}

type FieldSpec = {
  /** Feedback may expose this field. A new field needs an explicit privacy decision. */
  readonly feedback: boolean;
  /** Merge this as part of the household, which has its own rules. */
  readonly household?: true;
  readonly mergeCount?: keyof MergeCounts;
} & (
  | { readonly clamp: (value: number) => number; readonly shape: "level" | "levels" }
  | ({ readonly removeDefault?: true; readonly shape: "choices" } & ChoiceSpec)
  | { readonly required?: true; readonly shape: "list" }
  | { readonly shape: "animal-lists" | "flag" }
  | ({ readonly shape: "choice" } & ChoiceSpec)
);

type FieldShape<Value> =
  Value extends ReadonlySet<unknown>
    ? "list"
    : Value extends boolean
      ? "flag"
      : Value extends number
        ? "level"
        : Value extends string
          ? "choice"
          : NonNullable<Value[keyof Value]> extends ReadonlySet<unknown>
            ? "animal-lists"
            : NonNullable<Value[keyof Value]> extends number
              ? "levels"
              : "choices";

type ProgressFieldSpecs = {
  readonly [Field in ProgressField]: {
    readonly shape: FieldShape<ProgressState[Field]>;
  } & (Field extends keyof MergeCounts ? unknown : { readonly mergeCount: keyof MergeCounts });
} & Readonly<Record<keyof ProgressState, FieldSpec>>;

/** Shape, defaults, & policy metadata for every field that can become a progress fact. */
const PROGRESS_FIELD_SPECS = {
  almanac: { feedback: true, required: true, shape: "list" },
  almanacRecipes: { feedback: true, shape: "list" },
  animalCosmetics: { feedback: true, shape: "animal-lists" },
  animals: { feedback: true, shape: "animal-lists" },
  breakUpsDisabled: { feedback: true, household: true, shape: "flag" },
  childChoice: {
    choices: CHILD_CHOICES,
    default: "undeclared",
    factKind: "tick",
    feedback: true,
    household: true,
    shape: "choice",
  },
  cosmetics: { feedback: true, required: true, shape: "list" },
  hasUpperFloor: { feedback: true, shape: "flag" },
  heartLevels: {
    clamp: (value) => clampLevel(value, MAX_HEART_LEVEL),
    feedback: true,
    shape: "levels",
  },
  mineFloor: { clamp: clampMineFloor, feedback: true, shape: "level" },
  mountAppearances: { feedback: true, shape: "list" },
  museum: { feedback: true, required: true, shape: "list" },
  petCosmetics: { feedback: true, shape: "list" },
  petSkins: { feedback: true, shape: "list" },
  questStates: {
    choices: QUEST_STATES,
    default: "none",
    factKind: "quest",
    feedback: true,
    mergeCount: "quests",
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a fact's value is one of the field's own `choices`
    rank: (value) => questStateRank(value as QuestState),
    shape: "choices",
  },
  reachedSeason: {
    choices: SEASONS,
    default: "spring",
    factKind: "level",
    feedback: true,
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a fact's value is one of the field's own `choices`
    rank: (value) => seasonOrdinal(value as Season),
    shape: "choice",
  },
  renown: { clamp: clampRenownLevel, feedback: true, shape: "level" },
  skillLevels: {
    clamp: (value) => clampLevel(value, MAX_SKILL_LEVEL),
    feedback: true,
    shape: "levels",
  },
  spells: { feedback: true, required: true, shape: "list" },
  unlockedPerks: { feedback: true, mergeCount: "perks", shape: "list" },
  villagerRelationships: {
    choices: VILLAGER_RELATIONSHIPS,
    default: "undecided",
    factKind: "tick",
    feedback: true,
    household: true,
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a fact's value is one of the field's own `choices`
    rank: (value) => relationshipRank(value as VillagerRelationship),
    removeDefault: true,
    shape: "choices",
  },
} as const satisfies ProgressFieldSpecs;

const PROGRESS_FIELDS = recordKeys(PROGRESS_FIELD_SPECS);

type FieldsOfShape<Shape extends FieldSpec["shape"]> = {
  [Field in ProgressField]: (typeof PROGRESS_FIELD_SPECS)[Field]["shape"] extends Shape
    ? Field
    : never;
}[ProgressField];

type ProgressListField = FieldsOfShape<"list">;
const PROGRESS_LIST_FIELDS = PROGRESS_FIELDS.filter(
  (field): field is ProgressListField => PROGRESS_FIELD_SPECS[field].shape === "list",
);

const FEEDBACK_PROGRESS_FIELDS = PROGRESS_FIELDS.filter(
  (field) => (PROGRESS_FIELD_SPECS[field] as FieldSpec).feedback,
);

/**
 * Reads a field's value as `shape`, for code that handles every field by shape. Throws when the
 * field has another shape or no value. The result can change only when `progress` can;
 * ProgressFieldSpecs ties a field's shape to its value's type.
 */
function valueOfShape<Shape extends FieldSpec["shape"]>(
  progress: Mutable<ProgressState>,
  field: ProgressField,
  shape: Shape,
): Mutable<ShapeValues>[Shape];
function valueOfShape<Shape extends FieldSpec["shape"]>(
  progress: Partial<ProgressState>,
  field: ProgressField,
  shape: Shape,
): ShapeValues[Shape];
function valueOfShape(
  progress: Partial<ProgressState>,
  field: ProgressField,
  shape: FieldSpec["shape"],
): unknown {
  const value = progress[field];
  if (value === undefined || PROGRESS_FIELD_SPECS[field].shape !== shape) {
    throw new TypeError(`${field} has no ${shape} value.`);
  }
  return value;
}

const fieldFactKind = (spec: FieldSpec): FactKind => {
  if (spec.shape === "level" || spec.shape === "levels") {
    return "level";
  }
  return "factKind" in spec ? spec.factKind : "tick";
};

const fieldDefault = (
  spec: FieldSpec,
  SetType: new () => Set<string>,
  animalIds: readonly string[],
): boolean | number | object | string => {
  switch (spec.shape) {
    case "animal-lists": {
      return Object.fromEntries(animalIds.map((id) => [id, new SetType()]));
    }
    case "choice": {
      return spec.default;
    }
    case "choices":
    case "levels": {
      return {};
    }
    case "flag": {
      return false;
    }
    case "level": {
      return 0;
    }
    case "list": {
      return new SetType();
    }
  }
};

/** A fresh set of defaults. The store supplies reactive sets & the animals it displays. */
const createDefaultProgress = (
  SetType: new () => Set<string> = Set,
  animalIds: readonly string[] = [],
): Mutable<ProgressState> =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- fieldDefault builds each value from the shape that ProgressFieldSpecs ties to its type
  Object.fromEntries(
    PROGRESS_FIELDS.map((field) => [
      field,
      fieldDefault(PROGRESS_FIELD_SPECS[field], SetType, animalIds),
    ]),
  ) as unknown as Mutable<ProgressState>;

export {
  createDefaultProgress,
  FEEDBACK_PROGRESS_FIELDS,
  fieldFactKind,
  PROGRESS_FIELD_SPECS,
  PROGRESS_FIELDS,
  PROGRESS_LIST_FIELDS,
  valueOfShape,
};
export type { FactKind, FieldSpec, ProgressField, ProgressListField };
