import type { ItemId, Recipe, RecipeId } from "#lib/types/tracker-data.js";
import type { DeepReadonly } from "#lib/utils/deep-readonly.js";
import type { Mutable, Stateful } from "#lib/utils/mutable.js";

import type { RecipeAcquisitionContext } from "../acquisition/recipe-target.js";
import type { SourceDraft } from "../acquisition/required-sources.js";
import { SourceAccumulator } from "../acquisition/source-accumulator.js";
import type { PipelineDiagnostics } from "../diagnostics.js";
import { toItemId, toRecipeId } from "../ids.js";
import { compareStrings } from "../ordering.js";
import type { RawRecipeEntry, groupRecipes } from "./recipe-entries.js";
import type { RecipeNameSource } from "./recipe-names.js";
import { deriveRecipeNameSource } from "./recipe-names.js";

const createRecipeAcquisitionContext = (
  { grouped, itemIdToRecipeId }: DeepReadonly<ReturnType<typeof groupRecipes>>,
  diagnostics: Stateful<PipelineDiagnostics>,
  sharedSources: Stateful<SourceAccumulator<"recipes">> | undefined,
): RecipeAcquisitionContext => {
  const recipeIdByItemId = new Map<string, RecipeId>();
  for (const [itemId, recipeId] of itemIdToRecipeId) {
    recipeIdByItemId.set(itemId, toRecipeId(recipeId));
  }
  const sources = sharedSources ?? new SourceAccumulator("recipes");
  return {
    diagnostics,
    knownRecipeIds: new Set(grouped.keys()),
    recipeIdByItemId,
    sources,
  };
};

const collectRecipeDefault = (
  recipeId: RecipeId,
  group: readonly RawRecipeEntry[],
  { diagnostics, sources }: RecipeAcquisitionContext,
): void => {
  const flags = group.map((entry) => entry.isDefault);
  const allDefault = flags.every(Boolean);
  if (flags.some(Boolean) && !allDefault) {
    diagnostics.add({
      fieldPath: `recipes.${recipeId}.recipe_is_default`,
      kind: "mixed-recipe-default",
      message: `recipe "${recipeId}" has mixed recipe_is_default flags`,
      targetId: recipeId,
    });
  }
  if (allDefault) {
    sources.add(recipeId, { type: "default" });
  }
};

const addRecipeDraft = (
  {
    typedRecipeId,
    group,
    memberItemIds,
  }: Readonly<{
    group: readonly RawRecipeEntry[];
    memberItemIds: readonly ItemId[];
    typedRecipeId: RecipeId;
  }>,
  context: RecipeAcquisitionContext,
  {
    recipeMemberItems,
    recipeNameSources,
    recipes,
  }: Readonly<{
    recipeMemberItems: Mutable<Map<RecipeId, readonly ItemId[]>>;
    recipeNameSources: Stateful<Record<RecipeId, RecipeNameSource>>;
    recipes: Stateful<Record<RecipeId, SourceDraft<Omit<Recipe, "stationId">>>>;
  }>,
): void => {
  recipeMemberItems.set(typedRecipeId, memberItemIds);
  collectRecipeDefault(typedRecipeId, group, context);
  recipeNameSources[typedRecipeId] = deriveRecipeNameSource(typedRecipeId, group);
  recipes[typedRecipeId] = { sources: [] };
};

const buildRecipeDrafts = (
  grouped: ReadonlyMap<string, readonly RawRecipeEntry[]>,
  context: RecipeAcquisitionContext,
) => {
  const recipes: Record<RecipeId, SourceDraft<Omit<Recipe, "stationId">>> = {};
  const recipeNameSources: Record<RecipeId, RecipeNameSource> = {};
  const recipeMemberItems = new Map<RecipeId, ItemId[]>();
  for (const [recipeId, group] of grouped) {
    const typedRecipeId = toRecipeId(recipeId);
    const memberItemIds = group.map((entry) => toItemId(entry.itemId)).toSorted(compareStrings);
    addRecipeDraft({ group, memberItemIds, typedRecipeId }, context, {
      recipeMemberItems,
      recipeNameSources,
      recipes,
    });
  }
  return { recipeMemberItems, recipeNameSources, recipes };
};

export { buildRecipeDrafts, createRecipeAcquisitionContext };
