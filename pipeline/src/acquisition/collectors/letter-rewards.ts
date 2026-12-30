import type { AvailabilityCondition, Source } from "#lib/types/acquisition.js";
import type { Season } from "#lib/types/tracker-data.js";
import { SEASONS } from "#lib/types/tracker-data.js";
import type { Stateful } from "#lib/utils/mutable.js";

import type { SourceFieldLocation } from "../../data-shapes.js";
import {
  childTables,
  expectNumber,
  expectRecord,
  expectString,
  optionalField,
  tableAt,
  tablesIn,
} from "../../data-shapes.js";
import { errorMessage } from "../../error-message.js";
import { scrollTargetOf } from "../../extractor-helpers.js";
import { toItemId, toVillagerId } from "../../ids.js";
import type { ParsedGameData } from "../../parse/parse-fiddle.js";
import { sourceFileFor } from "../../parse/parse-fiddle.js";
import type { RequirementContext } from "../../parse/requirements.js";
import { parseRequirements } from "../../parse/requirements.js";
import type { RecipeAcquisitionContext } from "../recipe-target.js";
import { addRecipeScrollSource } from "../recipe-target.js";
import { projectRequirementExpressionToAvailability } from "../requirement-projector.js";
import type { SourceAccumulator } from "../source-accumulator.js";
import { withFestivalDate } from "./festival-letters.js";
import type { RewardTargets } from "./reward-targets.js";

type LetterRewardSource = Extract<
  Source,
  { type: "donate_item" | "letter" | "reach_day" | "ship_item" | "spouseGift" | "wedding" }
>;

const isSeason = (value: string): value is Season => SEASONS.some((season) => season === value);

const SUPPORTED_CONDITIONAL_LETTER_KEYS = new Set([
  "baby_is_due",
  "completed_quest",
  "invert",
  "or",
  "reached_renown_level",
  "seen_cutscene",
  "unlocked_deep_woods",
  "world_fact_is",
]);

const projectLetterAvailability = (
  requirements: Readonly<Record<string, unknown>>,
  context: SourceFieldLocation,
  requirementContext: RequirementContext,
): AvailabilityCondition | undefined => {
  if (Object.keys(requirements).length === 0) {
    return undefined;
  }
  const expression = parseRequirements(requirements, requirementContext, context);
  const availability = projectRequirementExpressionToAvailability(
    expression,
    requirementContext,
    context,
  );
  return availability.type === "always" ? undefined : availability;
};

const projectBirthdayLetterSource = (
  reqs: Readonly<Record<string, unknown>>,
  { letterId, context }: Readonly<{ context: SourceFieldLocation; letterId: string }>,
  requirementContext: RequirementContext,
): LetterRewardSource => {
  const availability = projectLetterAvailability(reqs, context, requirementContext);
  return {
    letterId,
    trigger: "birthday",
    type: "letter",
    ...(availability ? { availability } : {}),
  };
};

const readReachedDateSource = (date: unknown, context: SourceFieldLocation): LetterRewardSource => {
  const reachedDate = expectRecord(date, context);
  const season =
    reachedDate.season === undefined
      ? "spring"
      : expectString(reachedDate.season, {
          ...context,
          fieldPath: `${context.fieldPath}.season`,
        });
  if (!isSeason(season)) {
    throw new Error(
      `Invalid season for ${context.entityId}.${context.fieldPath}.season in ${context.sourcePath}`,
    );
  }
  return {
    triggerDate: {
      day:
        reachedDate.day === undefined
          ? 1
          : expectNumber(reachedDate.day, {
              ...context,
              fieldPath: `${context.fieldPath}.day`,
            }),
      season,
      ...(reachedDate.year === undefined
        ? {}
        : {
            year: expectNumber(reachedDate.year, {
              ...context,
              fieldPath: `${context.fieldPath}.year`,
            }),
          }),
    },
    type: "reach_day",
  };
};

const reachedDateLetterSource = (
  date: unknown,
  context: SourceFieldLocation,
  sourceWithRemainder: (source: LetterRewardSource, key: string) => LetterRewardSource,
): LetterRewardSource => {
  try {
    const source = readReachedDateSource(date, context);
    return sourceWithRemainder(source, "reached_date");
  } catch (error) {
    throw new Error(`unparseable-reached-date: ${errorMessage(error)}`, { cause: error });
  }
};

const classifyRelationshipAndItemLetter = (
  reqs: Readonly<Record<string, unknown>> | undefined,
  sourceWithRemainder: (source: LetterRewardSource, key: string) => LetterRewardSource,
): LetterRewardSource | undefined => {
  if (typeof reqs?.is_spouse === "string") {
    return sourceWithRemainder(
      { type: "spouseGift", villagerId: toVillagerId(reqs.is_spouse) },
      "is_spouse",
    );
  }
  if (typeof reqs?.shipped_item === "string") {
    return sourceWithRemainder(
      { triggerItemId: toItemId(reqs.shipped_item), type: "ship_item" },
      "shipped_item",
    );
  }
  if (typeof reqs?.donated_item === "string") {
    return sourceWithRemainder(
      { triggerItemId: toItemId(reqs.donated_item), type: "donate_item" },
      "donated_item",
    );
  }
  return undefined;
};

const classifyConditionalLetter = (
  reqs: Readonly<Record<string, unknown>> | undefined,
  { letterId, context }: Readonly<{ context: SourceFieldLocation; letterId: string }>,
  {
    recipes,
    requirementContext,
  }: Readonly<{ recipes: RecipeAcquisitionContext; requirementContext: RequirementContext }>,
): LetterRewardSource | undefined => {
  if (
    reqs &&
    Object.keys(reqs).length > 0 &&
    Object.keys(reqs).some((key) => SUPPORTED_CONDITIONAL_LETTER_KEYS.has(key))
  ) {
    const availability = projectLetterAvailability(reqs, context, requirementContext);
    return {
      letterId,
      trigger: "condition",
      type: "letter",
      ...(availability ? { availability } : {}),
    };
  }

  recipes.diagnostics.add({
    fieldPath: `letters.${letterId}.requirements`,
    kind: "letter-without-trigger",
    message: `letter "${letterId}" has rewards but no recognized requirement trigger`,
    targetId: letterId,
  });
  return undefined;
};

interface LetterRewardContext {
  readonly recipes: RecipeAcquisitionContext;
  readonly requirementContext: RequirementContext;
}

const classifyLetterTrigger = (
  reqs: Readonly<Record<string, unknown>> | undefined,
  context: SourceFieldLocation,
  letterContext: LetterRewardContext,
): LetterRewardSource | undefined => {
  const letterId = context.entityId ?? context.fieldPath;
  const sourceWithRemainder = (source: LetterRewardSource, key: string): LetterRewardSource => {
    const remainder = Object.fromEntries(
      Object.entries(reqs ?? {}).filter(([name]) => name !== key),
    );
    const availability = projectLetterAvailability(
      remainder,
      context,
      letterContext.requirementContext,
    );
    return availability ? { ...source, availability } : source;
  };

  if (reqs?.is_player_birthday === true) {
    return projectBirthdayLetterSource(
      reqs,
      { context, letterId },
      letterContext.requirementContext,
    );
  }
  const relational = classifyRelationshipAndItemLetter(reqs, sourceWithRemainder);
  if (relational) {
    return relational;
  }
  if (reqs?.reached_date !== undefined) {
    return reachedDateLetterSource(reqs.reached_date, context, sourceWithRemainder);
  }
  return classifyConditionalLetter(reqs, { context, letterId }, letterContext);
};

const readLetterRewardSource = (
  [letterId, letter]: readonly [string, Readonly<Record<string, unknown>>],
  fiddle: ParsedGameData,
  {
    recipes,
    requirementContext,
  }: Readonly<{ recipes: RecipeAcquisitionContext; requirementContext: RequirementContext }>,
): LetterRewardSource | undefined => {
  const reqs = tableAt(letter, "requirements");
  const source = classifyLetterTrigger(
    reqs,
    {
      entityId: letterId,
      fieldPath: "requirements.reached_date",
      sourcePath: sourceFileFor(fiddle, `letters.${letterId}`),
    },
    { recipes, requirementContext },
  );
  return withFestivalDate(letterId, source, fiddle);
};

const addLetterRewardEntries = (
  items: readonly unknown[],
  { letterId, source }: Readonly<{ letterId: string; source: LetterRewardSource }>,
  { accumulator, recipes }: Pick<RewardTargets, "accumulator" | "recipes">,
): void => {
  const addLetterEntry = (entry: Readonly<Record<string, unknown>>): void => {
    const scrollTarget = scrollTargetOf(entry);
    if (scrollTarget !== undefined) {
      addRecipeScrollSource(scrollTarget, source, {
        context: recipes,
        sourcePath: `letters/${letterId}`,
      });
      return;
    }

    const itemId = optionalField(entry, "item_name", toItemId);
    if (itemId !== undefined) {
      accumulator.add(itemId, source);
    }
  };
  for (const entry of tablesIn(items)) {
    addLetterEntry(entry);
  }
};

const collectLetterRewardSources = (
  fiddle: ParsedGameData,
  accumulator: Stateful<SourceAccumulator<"items">>,
  letterContext: LetterRewardContext,
): void => {
  const { recipes } = letterContext;
  const letters = tableAt(fiddle, "letters");
  if (!letters) {
    return;
  }

  const addLetterItems = (letterId: string, letter: Readonly<Record<string, unknown>>): void => {
    const items = Array.isArray(letter.items) ? letter.items : [];
    if (items.length === 0) {
      return;
    }

    const source = readLetterRewardSource([letterId, letter], fiddle, letterContext);
    if (!source) {
      return;
    }

    addLetterRewardEntries(items, { letterId, source }, { accumulator, recipes });
  };
  for (const [letterId, letter] of childTables(letters)) {
    addLetterItems(letterId, letter);
  }
};

export { collectLetterRewardSources };
