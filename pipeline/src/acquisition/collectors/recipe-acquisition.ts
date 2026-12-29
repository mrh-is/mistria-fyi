import type { Stateful } from "#lib/utils/mutable.js";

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
  readonly animalCosmeticSources: Stateful<AnimalCosmeticSourceAccumulator>;
  readonly cosmeticSources: Stateful<SourceAccumulator<"cosmetics">>;
  readonly itemSources: Stateful<SourceAccumulator<"items">>;
  readonly petCosmeticSources: Stateful<SourceAccumulator<"petCosmetics">>;
}

interface RecipeCollectionContext {
  readonly recipes: RecipeAcquisitionContext;
  readonly requirements: RequirementContext;
}

/** Collects recipe acquisition alongside the item & cosmetic sources from the same data. */
export const collectRecipeAcquisitionSources = (
  fiddle: ParsedGameData,
  { recipes, requirements }: RecipeCollectionContext,
  {
    animalCosmeticSources,
    cosmeticSources,
    itemSources,
    petCosmeticSources,
  }: OtherSourceAccumulators,
): void => {
  const targets = {
    accumulator: itemSources,
    animalCosmeticAccumulator: animalCosmeticSources,
    cosmeticAccumulator: cosmeticSources,
    petCosmeticAccumulator: petCosmeticSources,
    recipes,
  };
  collectRewardSources(fiddle, targets, requirements);
  collectStoreSources(fiddle, requirements, targets);
  collectExplorationSources(fiddle, targets);
  collectRecipeOnlySources(fiddle, recipes);
};
