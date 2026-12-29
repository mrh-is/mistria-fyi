import type { Mutable } from "#lib/utils/mutable.js";

import { compareStrings } from "../../ordering.js";
import type { AcquisitionSourceDiagnostic } from "./diagnostics.js";
import { isRecord } from "./json-values.js";

const reportRecipeCycle = (
  recipeId: string,
  stack: readonly string[],
  diagnostics: Mutable<AcquisitionSourceDiagnostic[]>,
): void => {
  const cycleStart = stack.indexOf(recipeId);
  const cycle = [...stack.slice(cycleStart), recipeId];
  diagnostics.push({
    fieldPath: `recipes.${recipeId}.sources`,
    kind: "recipe-cycle",
    message: `Recipe source cycle: ${cycle.join(" -> ")}`,
    targetId: recipeId,
  });
};

interface RecipeCycleTraversal {
  readonly diagnostics: Mutable<AcquisitionSourceDiagnostic[]>;
  readonly resolved: Mutable<Set<string>>;
  readonly stack: Mutable<string[]>;
  readonly visiting: Mutable<Set<string>>;
}

const visitRecipeDependencies = (
  recipeId: string,
  graph: ReadonlyMap<string, readonly string[]>,
  traversal: RecipeCycleTraversal,
): void => {
  const { resolved, stack, visiting } = traversal;
  visiting.add(recipeId);
  stack.push(recipeId);
  for (const dependency of graph.get(recipeId) ?? []) {
    findRecipeCycle(dependency, graph, traversal);
  }
  stack.pop();
  visiting.delete(recipeId);
  resolved.add(recipeId);
};

const findRecipeCycle = (
  recipeId: string,
  graph: ReadonlyMap<string, readonly string[]>,
  traversal: RecipeCycleTraversal,
): void => {
  const { diagnostics, resolved, stack, visiting } = traversal;
  if (resolved.has(recipeId)) {
    return;
  }
  if (visiting.has(recipeId)) {
    reportRecipeCycle(recipeId, stack, diagnostics);
    return;
  }

  visitRecipeDependencies(recipeId, graph, traversal);
};

const buildRecipeDependencyGraph = (
  recipes: Readonly<Record<string, unknown>>,
): Map<string, string[]> => {
  const graph = new Map<string, string[]>();
  for (const [recipeId, recipe] of Object.entries(recipes)) {
    const recipeSources = isRecord(recipe) ? recipe.sources : undefined;
    const dependencies = (Array.isArray(recipeSources) ? recipeSources : [])
      .filter((source) => isRecord(source))
      .flatMap((source) =>
        source.type === "recipe" && typeof source.recipeId === "string" ? [source.recipeId] : [],
      )
      .filter((dependency) => dependency in recipes)
      .toSorted((left, right) => compareStrings(left, right));
    graph.set(recipeId, dependencies);
  }
  return graph;
};

const validateRecipeCycles = (
  recipes: unknown,
  diagnostics: Mutable<AcquisitionSourceDiagnostic[]>,
): void => {
  // Shape problems are reported by validateEntities; cycle detection only follows valid edges.
  if (!isRecord(recipes)) {
    return;
  }
  const graph = buildRecipeDependencyGraph(recipes);

  const traversal: RecipeCycleTraversal = {
    diagnostics,
    resolved: new Set(),
    stack: [],
    visiting: new Set(),
  };
  for (const recipeId of [...graph.keys()].toSorted((left, right) => compareStrings(left, right))) {
    findRecipeCycle(recipeId, graph, traversal);
  }
};

export { validateRecipeCycles };
