import { hasText } from "#lib/utils/has-text.js";
import type { Stateful } from "#lib/utils/mutable.js";
import { isRecord } from "#lib/utils/record.js";

import { expectRecord, tableAt } from "../data-shapes.js";
import type { ParsedGameData } from "./parse-fiddle.js";
import { sourceFileFor } from "./parse-fiddle.js";
import type { ValueEvaluationContext } from "./resolve-value.js";
import { itemError, resolveValueField } from "./resolve-value.js";

const indexItem = (
  {
    itemId,
    item,
    itemRoot,
    sourceFile,
  }: Readonly<{ item: unknown; itemId: string; itemRoot: string; sourceFile: string }>,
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
  { itemRoot, itemsInFile }: Readonly<{ itemRoot: string; itemsInFile: unknown }>,
  { itemRootPathById, itemsById }: Pick<ValueEvaluationContext, "itemRootPathById" | "itemsById">,
): void => {
  const sourceFile = sourceFileFor(fiddle, itemRoot);
  for (const [itemId, item] of Object.entries(
    expectRecord(itemsInFile, { fieldPath: itemRoot, sourcePath: sourceFile }),
  )) {
    indexItem({ item, itemId, itemRoot, sourceFile }, fiddle, { itemRootPathById, itemsById });
  }
};

const indexItems = (fiddle: ParsedGameData, itemsRoot: Readonly<Record<string, unknown>>) => {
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
  item: Readonly<Record<string, unknown>>,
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
const evaluateExpressions = (fiddle: Stateful<ParsedGameData>): void => {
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

export { evaluateExpressions };
