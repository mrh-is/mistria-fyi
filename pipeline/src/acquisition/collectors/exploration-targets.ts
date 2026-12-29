import type { RecipeAcquisitionContext } from "../recipe-target.js";
import type { SourceAccumulator } from "../source-accumulator.js";

interface ExplorationTargets {
  accumulator: SourceAccumulator<"items">;
  cosmeticAccumulator: SourceAccumulator<"cosmetics">;
  recipes: RecipeAcquisitionContext;
}

export type { ExplorationTargets };
