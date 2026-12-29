import { hasText } from "#lib/utils/has-text.js";
import { isRecord } from "#lib/utils/record.js";

import { expectRecord, optionalString, tableAt } from "../data-shapes.js";
import type { ResolutionState } from "../extractor-helpers.js";
import { sourceFileFor } from "./parse-fiddle.js";
import type { ParsedGameData } from "./parse-fiddle.js";

type ResolvableValueField = "bin" | "store";

interface ValueEvaluationContext {
  dependencyPathStack: string[];
  fiddle: ParsedGameData;
  itemRootPathById: Map<string, string>;
  itemsById: Map<string, Record<string, unknown>>;
  resolutionStateByValuePath: Map<string, ResolutionState>;
}

const indexItem = (
  {
    itemId,
    item,
    itemRoot,
    sourceFile,
  }: { item: unknown; itemId: string; itemRoot: string; sourceFile: string },
  fiddle: ParsedGameData,
  { itemRootPathById, itemsById }: Pick<ValueEvaluationContext, "itemRootPathById" | "itemsById">,
): void => {
  if (isRecord(item)) {
    const priorRoot = itemRootPathById.get(itemId);
    if (hasText(priorRoot)) {
      throw new Error(
        `Duplicate item ID "${itemId}" in ${sourceFile} and ${sourceFileFor(fiddle, priorRoot)}`,
      );
    }
    itemsById.set(itemId, item);
    itemRootPathById.set(itemId, itemRoot);
  }
};

const indexItemsInFile = (
  fiddle: ParsedGameData,
  { itemRoot, itemsInFile }: { itemRoot: string; itemsInFile: unknown },
  { itemRootPathById, itemsById }: Pick<ValueEvaluationContext, "itemRootPathById" | "itemsById">,
): void => {
  const sourceFile = sourceFileFor(fiddle, itemRoot);
  for (const [itemId, item] of Object.entries(
    expectRecord(itemsInFile, { fieldPath: itemRoot, sourcePath: sourceFile }),
  )) {
    indexItem({ item, itemId, itemRoot, sourceFile }, fiddle, { itemRootPathById, itemsById });
  }
};

const indexItems = (fiddle: ParsedGameData, itemsRoot: Record<string, unknown>) => {
  const itemsById = new Map<string, Record<string, unknown>>();
  const itemRootPathById = new Map<string, string>();
  for (const [categoryId, categoryFiles] of Object.entries(itemsRoot)) {
    for (const [fileStem, itemsInFile] of Object.entries(
      expectRecord(categoryFiles, { fieldPath: `items.${categoryId}`, sourcePath: "fiddle" }),
    )) {
      indexItemsInFile(
        fiddle,
        { itemRoot: `items.${categoryId}.${fileStem}`, itemsInFile },
        { itemRootPathById, itemsById },
      );
    }
  }
  return { itemRootPathById, itemsById };
};

const resolveItemValues = (context: ValueEvaluationContext): number => {
  let resolved = 0;

  for (const [itemId, item] of context.itemsById) {
    const value = tableAt(item, "value");
    if (typeof value?.bin === "string") {
      resolveValueField(itemId, { field: "bin" }, context);
      resolved++;
    }
    if (typeof value?.store === "string") {
      resolveValueField(itemId, { field: "store" }, context);
      resolved++;
    }
  }
  return resolved;
};

const checkValue = (
  itemId: string,
  item: Record<string, unknown>,
  context: ValueEvaluationContext,
): void => {
  const value = tableAt(item, "value");
  if (!value) {
    return;
  }
  for (const field of ["bin", "store"] as const) {
    if (typeof value[field] === "string") {
      throw itemError(
        context,
        itemId,
        `Unresolved expression "${value[field]}" on "${itemId}.value.${field}"`,
      );
    }
  }
};
const checkResolvedItems = (context: ValueEvaluationContext): void => {
  // Enforce complete resolution: no string expressions should remain
  for (const [itemId, item] of context.itemsById) {
    checkValue(itemId, item, context);
  }
};

/**
 * Resolves supported item value expressions by mutating the parsed tree in place.
 * Item IDs must be globally unique across item TOML files. Only `self.recipe * N` and
 * `<item_id>.store * N` inline forms are supported. An absent state-map entry means
 * unvisited; revisiting `visiting` reports a dependency cycle. Every claimed string
 * `bin` or `store` value must become numeric before extraction.
 */
const evaluateExpressions = (fiddle: ParsedGameData): void => {
  const itemsRoot = tableAt(fiddle, "items");
  if (!itemsRoot) {
    return;
  }

  const { itemRootPathById, itemsById } = indexItems(fiddle, itemsRoot);

  const context: ValueEvaluationContext = {
    dependencyPathStack: [],
    fiddle,
    itemRootPathById,
    itemsById,
    resolutionStateByValuePath: new Map(),
  };
  const resolved = resolveItemValues(context);

  checkResolvedItems(context);

  console.log(`  Expressions: ${resolved} values resolved`);
};

const ingredientCount = (
  ingredient: Record<string, unknown>,
  { itemId, ingredientItemId }: { ingredientItemId: string; itemId: string },
  context: ValueEvaluationContext,
): number => {
  if (
    ingredient.count !== undefined &&
    (typeof ingredient.count !== "number" || ingredient.count <= 0)
  ) {
    throw itemError(
      context,
      itemId,
      `Recipe for "${itemId}" has invalid count for "${ingredientItemId}"`,
    );
  }
  return ingredient.count ?? 1;
};

const resolveIngredientValue = (
  ingredientItemId: string,
  itemId: string,
  context: ValueEvaluationContext,
): number => {
  const ingredientItem = context.itemsById.get(ingredientItemId);
  if (!ingredientItem) {
    throw itemError(
      context,
      itemId,
      `Recipe for "${itemId}" references missing item "${ingredientItemId}"`,
    );
  }

  let ingredientValue = resolveValueField(
    ingredientItemId,
    { field: "bin", requesterId: itemId },
    context,
  );
  ingredientValue ??= resolveValueField(
    ingredientItemId,
    { field: "store", requesterId: itemId },
    context,
  );
  if (typeof ingredientValue !== "number") {
    throw itemError(
      context,
      itemId,
      `Recipe for "${itemId}" uses "${ingredientItemId}", which has neither numeric bin nor store value`,
    );
  }
  return ingredientValue;
};

const readIngredientItemId = (
  ingredient: Record<string, unknown>,
  itemId: string,
  context: ValueEvaluationContext,
): string | undefined => {
  const ingredientItemId = optionalString(ingredient, "item");
  if (!hasText(ingredientItemId)) {
    // Skip non-item recipe costs (time, essence)
    if (typeof ingredient.hours === "number" || typeof ingredient.essence === "number") {
      return;
    }
    throw itemError(context, itemId, `Malformed recipe entry on item "${itemId}"`);
  }
  return ingredientItemId;
};

const calculateRecipeCost = (
  itemId: string,
  item: Record<string, unknown>,
  context: ValueEvaluationContext,
): number => {
  const { recipe } = item;
  if (!Array.isArray(recipe)) {
    throw itemError(context, itemId, `Item "${itemId}" has self.recipe value but no recipe array`);
  }

  let total = 0;
  const addIngredientCost = (ingredient: unknown): void => {
    if (!isRecord(ingredient)) {
      throw itemError(context, itemId, `Malformed recipe entry on item "${itemId}"`);
    }
    const ingredientItemId = readIngredientItemId(ingredient, itemId, context);
    if (ingredientItemId === undefined) {
      return;
    }

    const count = ingredientCount(ingredient, { ingredientItemId, itemId }, context);

    const ingredientValue = resolveIngredientValue(ingredientItemId, itemId, context);
    total += ingredientValue * count;
  };
  // Recipe costs ignore numeric `hours` and `essence` entries, default missing counts to one,
  // reject invalid counts, prefer `bin`, fall back to `store`, and preserve zero as valid.
  for (const ingredient of recipe) {
    addIngredientCost(ingredient);
  }

  return total;
};

const itemError = (context: ValueEvaluationContext, itemId: string, message: string): Error => {
  const itemRoot = context.itemRootPathById.get(itemId);
  if (!hasText(itemRoot)) {
    return new Error(message);
  }
  return new Error(`${message} in ${sourceFileFor(context.fiddle, itemRoot)}`);
};

interface ItemValueExpression {
  expression: string;
  item: Record<string, unknown>;
  itemId: string;
}

const resolveRecipeExpression = (
  { expression, item, itemId }: ItemValueExpression,
  selfRecipeMatch: RegExpExecArray,
  context: ValueEvaluationContext,
): number => {
  const multiplier = Number(selfRecipeMatch[1]);
  if (!Number.isFinite(multiplier) || multiplier <= 0) {
    throw itemError(
      context,
      itemId,
      `Invalid recipe multiplier "${selfRecipeMatch[1]}" in expression "${expression}" on item "${itemId}"`,
    );
  }
  const recipeCost = calculateRecipeCost(itemId, item, context);
  return Math.round(recipeCost * multiplier);
};

const resolveStoreExpression = (
  { expression, itemId }: { expression: string; itemId: string },
  refStoreMatch: RegExpExecArray,
  context: ValueEvaluationContext,
): number => {
  const [, referencedItemId] = refStoreMatch;
  const count = Math.trunc(Number(refStoreMatch[2]));
  const referencedStoreValue = resolveValueField(
    referencedItemId,
    { field: "store", requesterId: itemId },
    context,
  );
  if (typeof referencedStoreValue !== "number") {
    throw itemError(
      context,
      itemId,
      `Expression "${expression}" on item "${itemId}": "${referencedItemId}.store" is not a number (got ${typeof referencedStoreValue})`,
    );
  }
  return referencedStoreValue * count;
};

const resolveExpression = (
  request: ItemValueExpression,
  context: ValueEvaluationContext,
): number => {
  const { expression, itemId } = request;
  // Supported inline forms are `self.recipe * N`, which resolves recipe cost, and
  // `<item_id>.store * N`, which multiplies a referenced store value. No other forms are
  // accepted.
  const selfRecipeMatch = /^self\.recipe\s*\*\s*(?<multiplier>\d+(?:\.\d+)?)$/u.exec(expression);
  if (selfRecipeMatch) {
    return resolveRecipeExpression(request, selfRecipeMatch, context);
  }

  const refStoreMatch = /^(?<item>\w+)\.store\s*\*\s*(?<count>\d+)$/u.exec(expression);
  if (refStoreMatch) {
    return resolveStoreExpression(request, refStoreMatch, context);
  }

  throw itemError(
    context,
    itemId,
    `Unknown expression pattern "${expression}" on item "${itemId}"`,
  );
};

const beginValueResolution = (
  key: string,
  itemId: string,
  context: ValueEvaluationContext,
): void => {
  if (context.resolutionStateByValuePath.get(key) === "visiting") {
    throw itemError(
      context,
      itemId,
      `Value cycle: ${[...context.dependencyPathStack, key].join(" -> ")}`,
    );
  }
  context.resolutionStateByValuePath.set(key, "visiting");
  context.dependencyPathStack.push(key);
};

const resolveItemExpression = (
  raw: unknown,
  {
    itemId,
    field,
    item,
    value,
  }: {
    field: ResolvableValueField;
    item: Record<string, unknown>;
    itemId: string;
    value: Record<string, unknown>;
  },
  context: ValueEvaluationContext,
): number => {
  if (typeof raw !== "string") {
    throw itemError(
      context,
      itemId,
      `Item "${itemId}" value.${field} must be a number or expression`,
    );
  }

  const key = `${itemId}.value.${field}`;
  beginValueResolution(key, itemId, context);
  const resolved = resolveExpression({ expression: raw, item, itemId }, context);
  context.dependencyPathStack.pop();
  context.resolutionStateByValuePath.set(key, "resolved");
  value[field] = resolved;
  return resolved;
};

interface ValueFieldRequest {
  field: ResolvableValueField;
  requesterId?: string;
}

const resolveValueField = (
  itemId: string,
  { field, requesterId = itemId }: ValueFieldRequest,
  context: ValueEvaluationContext,
): number | undefined => {
  const item = context.itemsById.get(itemId);
  if (!item) {
    throw itemError(context, requesterId, `Value dependency references missing item "${itemId}"`);
  }
  const value = tableAt(item, "value");
  const raw = value?.[field];
  if (!value || raw === undefined) {
    return undefined;
  }
  if (typeof raw === "number") {
    return raw;
  }
  return resolveItemExpression(raw, { field, item, itemId, value }, context);
};

export { evaluateExpressions };
