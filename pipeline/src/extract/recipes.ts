import type { ItemId, Recipe, RecipeId } from "#lib/types/tracker-data.js";
import type { Stateful } from "#lib/utils/mutable.js";
import { recordKeys } from "#lib/utils/record.js";

import { AnimalCosmeticSourceAccumulator } from "../acquisition/animal-cosmetic-source-accumulator.js";
import { collectRecipeAcquisitionSources } from "../acquisition/collectors/recipe-acquisition.js";
import type { RecipeAcquisitionContext } from "../acquisition/recipe-target.js";
import type { SourceDraft } from "../acquisition/required-sources.js";
import { SourceAccumulator } from "../acquisition/source-accumulator.js";
import { tableAt } from "../data-shapes.js";
import { PipelineDiagnostics } from "../diagnostics.js";
import type { EditableRegistry } from "../enrich/editable-tracker-data.js";
import type { ParsedGameData } from "../parse/parse-fiddle.js";
import { createRequirementContext } from "../parse/requirements.js";
import type { CutsceneQuestMap } from "./cutscene-quest-entry.js";
import { buildRecipeDrafts, createRecipeAcquisitionContext } from "./recipe-drafts.js";
import { groupRecipes } from "./recipe-entries.js";
import type { RecipeNameSource } from "./recipe-names.js";

const collectStandaloneRecipeSources = (
  { fiddle, cutsceneMap }: Readonly<{ cutsceneMap: CutsceneQuestMap; fiddle: ParsedGameData }>,
  context: RecipeAcquisitionContext,
  recipes: EditableRegistry<ReturnType<typeof buildRecipeDrafts>["recipes"]>,
): void => {
  const requirements = createRequirementContext(tableAt(fiddle, "requirements"), cutsceneMap);
  collectRecipeAcquisitionSources(
    fiddle,
    { recipes: context, requirements },
    {
      animalCosmeticSources: new AnimalCosmeticSourceAccumulator(),
      cosmeticSources: new SourceAccumulator("cosmetics"),
      itemSources: new SourceAccumulator("items"),
      petCosmeticSources: new SourceAccumulator("petCosmetics"),
    },
  );
  for (const recipeId of recordKeys(recipes)) {
    recipes[recipeId].sources = context.sources.get(recipeId);
  }
};

interface RecipeExtractionContext {
  readonly sharedDiagnostics?: Stateful<PipelineDiagnostics>;
  readonly sharedSources?: Stateful<SourceAccumulator<"recipes">>;
}

/**
 * Extracts recipe identity, names, & native defaults. In assembly, pass the shared accumulator
 * and collect acquisition after this function. Standalone callers use the same collectors here.
 */
const extractRecipes = (
  fiddle: ParsedGameData,
  cutsceneMap: CutsceneQuestMap = {},
  { sharedDiagnostics, sharedSources }: RecipeExtractionContext = {},
): {
  recipeIdByItemId: ReadonlyMap<string, RecipeId>;
  recipeMemberItems: Map<RecipeId, ItemId[]>;
  recipeNameSources: Record<RecipeId, RecipeNameSource>;
  recipes: Record<RecipeId, SourceDraft<Omit<Recipe, "stationId">>>;
} => {
  const diagnostics = sharedDiagnostics ?? new PipelineDiagnostics();
  const { grouped, itemIdToRecipeId } = groupRecipes(fiddle, diagnostics);

  const context = createRecipeAcquisitionContext(
    { grouped, itemIdToRecipeId },
    diagnostics,
    sharedSources,
  );

  const { recipeMemberItems, recipeNameSources, recipes } = buildRecipeDrafts(grouped, context);

  if (!sharedSources) {
    collectStandaloneRecipeSources({ cutsceneMap, fiddle }, context, recipes);
  }

  if (!sharedDiagnostics) {
    diagnostics.validate();
  }
  return {
    recipeIdByItemId: context.recipeIdByItemId,
    recipeMemberItems,
    recipeNameSources,
    recipes,
  };
};

export { extractRecipes };
