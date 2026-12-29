import type { ParsedGameData } from "../../parse/parse-fiddle.js";
import type { RequirementContext } from "../../parse/requirements.js";
import type { AnimalCosmeticSourceAccumulator } from "../animal-cosmetic-source-accumulator.js";
import type { RecipeAcquisitionContext } from "../recipe-target.js";
import type { SourceAccumulator } from "../source-accumulator.js";
import { collectExplorationSources } from "./exploration.js";
import { collectRecipeOnlySources } from "./recipe-only.js";
import { collectRewardSources } from "./rewards.js";
import { collectStoreSources } from "./stores.js";

interface OtherSourceAccumulators {
  animalCosmeticSources: AnimalCosmeticSourceAccumulator;
  cosmeticSources: SourceAccumulator<"cosmetics">;
  itemSources: SourceAccumulator<"items">;
  petCosmeticSources: SourceAccumulator<"petCosmetics">;
}

/** Collects recipe acquisition alongside the item & cosmetic sources from the same data. */
export const collectRecipeAcquisitionSources = (
  fiddle: ParsedGameData,
  recipeContext: RecipeAcquisitionContext,
  requirementContext: RequirementContext,
  {
    animalCosmeticSources,
    cosmeticSources,
    itemSources,
    petCosmeticSources,
  }: OtherSourceAccumulators,
): void => {
  collectRewardSources(
    fiddle,
    itemSources,
    cosmeticSources,
    animalCosmeticSources,
    petCosmeticSources,
    recipeContext,
    requirementContext,
  );
  collectStoreSources(
    fiddle,
    requirementContext,
    itemSources,
    cosmeticSources,
    animalCosmeticSources,
    recipeContext,
  );
  collectExplorationSources(fiddle, itemSources, cosmeticSources, recipeContext);
  collectRecipeOnlySources(fiddle, recipeContext);
};
