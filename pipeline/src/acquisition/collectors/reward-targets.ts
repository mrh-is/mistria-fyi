import type { Stateful } from "#lib/utils/mutable.js";

import type { AnimalCosmeticSourceAccumulator } from "../animal-cosmetic-source-accumulator.js";
import type { RecipeAcquisitionContext } from "../recipe-target.js";
import type { SourceAccumulator } from "../source-accumulator.js";

interface RewardTargets {
  readonly accumulator: Stateful<SourceAccumulator<"items">>;
  readonly animalCosmeticAccumulator: Stateful<AnimalCosmeticSourceAccumulator>;
  readonly cosmeticAccumulator: Stateful<SourceAccumulator<"cosmetics">>;
  readonly recipes: RecipeAcquisitionContext;
}

type RecipeRewardTargets = Pick<RewardTargets, "accumulator" | "cosmeticAccumulator" | "recipes">;

export type { RecipeRewardTargets, RewardTargets };
