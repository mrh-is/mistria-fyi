import type { RecipeId } from "#lib/types/tracker-data.js";
import type { Stateful } from "#lib/utils/mutable.js";

import type { PipelineDiagnostics } from "../diagnostics.js";
import { toRecipeId } from "../ids.js";
import type { PipelineSource as Source } from "./pipeline-source.js";
import type { SourceAccumulator } from "./source-accumulator.js";

interface RecipeAcquisitionContext {
  readonly diagnostics: Stateful<PipelineDiagnostics>;
  readonly knownRecipeIds: ReadonlySet<string>;
  readonly recipeIdByItemId: ReadonlyMap<string, RecipeId>;
  readonly sources: Stateful<SourceAccumulator<"recipes">>;
}

const resolveRecipeTarget = (
  target: string,
  context: RecipeAcquisitionContext,
  sourcePath: string,
): RecipeId | undefined => {
  const recipeId = context.recipeIdByItemId.get(target);
  if (recipeId !== undefined) {
    return recipeId;
  }
  if (context.knownRecipeIds.has(target)) {
    return toRecipeId(target);
  }
  context.diagnostics.add({
    fieldPath: sourcePath,
    kind: "unresolved-scroll-target",
    message: `scroll target "${target}" in ${sourcePath} has no matching item`,
    targetId: target,
  });
  return undefined;
};

interface RecipeScrollLocation {
  readonly context: RecipeAcquisitionContext;
  readonly sourcePath: string;
}

const addRecipeScrollSource = (
  target: string,
  source: Source,
  { context, sourcePath }: RecipeScrollLocation,
): void => {
  const recipeId = resolveRecipeTarget(target, context, sourcePath);
  if (recipeId !== undefined) {
    context.sources.add(recipeId, source);
  }
};

export { addRecipeScrollSource, resolveRecipeTarget };
export type { RecipeAcquisitionContext };
