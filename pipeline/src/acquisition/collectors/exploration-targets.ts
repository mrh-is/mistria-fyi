import type { Stateful } from "#lib/utils/mutable.js";

import type { RecipeAcquisitionContext } from "../recipe-target.js";
import type { SourceAccumulator } from "../source-accumulator.js";

interface ExplorationTargets {
  readonly accumulator: Stateful<SourceAccumulator<"items">>;
  readonly cosmeticAccumulator: Stateful<SourceAccumulator<"cosmetics">>;
  readonly recipes: RecipeAcquisitionContext;
}

export type { ExplorationTargets };
