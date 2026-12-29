import type { AnimalCosmeticSourceAccumulator } from "../animal-cosmetic-source-accumulator.js";
import type { RecipeAcquisitionContext } from "../recipe-target.js";
import type { SourceAccumulator } from "../source-accumulator.js";

interface RewardTargets {
  accumulator: SourceAccumulator<"items">;
  animalCosmeticAccumulator: AnimalCosmeticSourceAccumulator;
  cosmeticAccumulator: SourceAccumulator<"cosmetics">;
  recipes: RecipeAcquisitionContext;
}

type RecipeRewardTargets = Pick<RewardTargets, "accumulator" | "cosmeticAccumulator" | "recipes">;

export type { RecipeRewardTargets, RewardTargets };
