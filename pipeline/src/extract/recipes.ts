import { LOCALE_CODES } from "#lib/types/locale.js";
import type { LocaleCode } from "#lib/types/locale.js";
import type { ItemId, Recipe, RecipeId } from "#lib/types/tracker-data.js";
import { hasText } from "#lib/utils/has-text.js";
import { recordEntries, recordFromKeys, recordKeys } from "#lib/utils/record.js";

import { AnimalCosmeticSourceAccumulator } from "../acquisition/animal-cosmetic-source-accumulator.js";
import { collectRecipeAcquisitionSources } from "../acquisition/collectors/recipe-acquisition.js";
import type { RecipeAcquisitionContext } from "../acquisition/recipe-target.js";
import type { SourceDraft } from "../acquisition/required-sources.js";
import { SourceAccumulator } from "../acquisition/source-accumulator.js";
import { optionalBoolean, optionalString, tableAt } from "../data-shapes.js";
import { PipelineDiagnostics } from "../diagnostics.js";
import { appendToMultimap, forEachItem } from "../extractor-helpers.js";
import { toItemId, toRecipeId } from "../ids.js";
import { compareStrings } from "../ordering.js";
import type { ParsedGameData } from "../parse/parse-fiddle.js";
import { createRequirementContext } from "../parse/requirements.js";
import type { CutsceneQuestMap } from "./cutscene-quest-entry.js";
import { craftingMenuProducts } from "./recipe-menus.js";

interface RecipeNameSource {
  englishName: string;
  itemId: ItemId;
}

interface RawRecipeEntry {
  isDefault: boolean;
  itemId: string;
  name: string;
  recipeId: string;
}

const deriveRecipeLocaleNames = (
  sources: Record<RecipeId, RecipeNameSource>,
  itemLocaleNames: Record<LocaleCode, Record<ItemId, string>>,
): Record<LocaleCode, Record<RecipeId, string>> => {
  const localeNames = recordFromKeys<LocaleCode, Record<RecipeId, string>>(
    LOCALE_CODES,
    () => ({}),
  );
  for (const [recipeId, source] of recordEntries(sources)) {
    localeNames.en[recipeId] = source.englishName;
    const translatedLocales = LOCALE_CODES.filter((locale) => locale !== "en");
    for (const locale of translatedLocales) {
      const name = itemLocaleNames[locale][source.itemId];
      if (!name) {
        throw new Error(`Recipe "${recipeId}" has no "${locale}" item name for "${source.itemId}"`);
      }
      localeNames[locale][recipeId] = name;
    }
  }
  return localeNames;
};

const craftingMenuRecipeIds = (fiddle: ParsedGameData, entries: RawRecipeEntry[]) => {
  const menuProducts = craftingMenuProducts(fiddle);
  return (
    menuProducts &&
    new Set(
      entries.filter(({ itemId }) => menuProducts.has(itemId)).map(({ recipeId }) => recipeId),
    )
  );
};

const groupRecipes = (fiddle: ParsedGameData, diagnostics: PipelineDiagnostics) => {
  const entries = collectRecipeEntries(fiddle);
  const menuRecipeIds = craftingMenuRecipeIds(fiddle, entries);
  const itemIdToRecipeId = new Map<string, string>();
  const grouped = new Map<string, RawRecipeEntry[]>();
  const menuEntries = entries.filter(
    (entry) => !menuRecipeIds || menuRecipeIds.has(entry.recipeId),
  );
  for (const entry of menuEntries) {
    itemIdToRecipeId.set(entry.itemId, entry.recipeId);
    appendToMultimap(grouped, entry.recipeId, entry);
  }
  validateRecipeIdCollisions(itemIdToRecipeId, grouped, diagnostics);
  return { grouped, itemIdToRecipeId };
};

const createRecipeAcquisitionContext = (
  { grouped, itemIdToRecipeId }: ReturnType<typeof groupRecipes>,
  diagnostics: PipelineDiagnostics,
  sharedSources: SourceAccumulator<"recipes"> | undefined,
): RecipeAcquisitionContext => {
  const recipeIdByItemId = new Map<string, RecipeId>();
  for (const [itemId, recipeId] of itemIdToRecipeId) {
    recipeIdByItemId.set(itemId, toRecipeId(recipeId));
  }
  const sources = sharedSources ?? new SourceAccumulator("recipes");
  return {
    diagnostics,
    knownRecipeIds: new Set(grouped.keys()),
    recipeIdByItemId,
    sources,
  };
};

const collectRecipeDefault = (
  recipeId: RecipeId,
  group: RawRecipeEntry[],
  { diagnostics, sources }: RecipeAcquisitionContext,
): void => {
  const flags = group.map((entry) => entry.isDefault);
  const allDefault = flags.every(Boolean);
  if (flags.some(Boolean) && !allDefault) {
    diagnostics.add({
      fieldPath: `recipes.${recipeId}.recipe_is_default`,
      kind: "mixed-recipe-default",
      message: `recipe "${recipeId}" has mixed recipe_is_default flags`,
      targetId: recipeId,
    });
  }
  if (allDefault) {
    sources.add(recipeId, { type: "default" });
  }
};

const addRecipeDraft = (
  {
    typedRecipeId,
    group,
    memberItemIds,
  }: { group: RawRecipeEntry[]; memberItemIds: ItemId[]; typedRecipeId: RecipeId },
  context: RecipeAcquisitionContext,
  {
    recipeMemberItems,
    recipeNameSources,
    recipes,
  }: {
    recipeMemberItems: Map<RecipeId, ItemId[]>;
    recipeNameSources: Record<RecipeId, RecipeNameSource>;
    recipes: Record<RecipeId, SourceDraft<Omit<Recipe, "stationId">>>;
  },
): void => {
  recipeMemberItems.set(typedRecipeId, memberItemIds);
  collectRecipeDefault(typedRecipeId, group, context);
  recipeNameSources[typedRecipeId] = deriveRecipeNameSource(typedRecipeId, group);
  recipes[typedRecipeId] = { sources: [] };
};

const buildRecipeDrafts = (
  grouped: Map<string, RawRecipeEntry[]>,
  context: RecipeAcquisitionContext,
) => {
  const recipes: Record<RecipeId, SourceDraft<Omit<Recipe, "stationId">>> = {};
  const recipeNameSources: Record<RecipeId, RecipeNameSource> = {};
  const recipeMemberItems = new Map<RecipeId, ItemId[]>();
  for (const [recipeId, group] of grouped) {
    const typedRecipeId = toRecipeId(recipeId);
    const memberItemIds = group.map((entry) => toItemId(entry.itemId)).toSorted(compareStrings);
    addRecipeDraft({ group, memberItemIds, typedRecipeId }, context, {
      recipeMemberItems,
      recipeNameSources,
      recipes,
    });
  }
  return { recipeMemberItems, recipeNameSources, recipes };
};

const collectStandaloneRecipeSources = (
  { fiddle, cutsceneMap }: { cutsceneMap: CutsceneQuestMap; fiddle: ParsedGameData },
  context: RecipeAcquisitionContext,
  recipes: ReturnType<typeof buildRecipeDrafts>["recipes"],
): void => {
  const requirements = createRequirementContext(tableAt(fiddle, "requirements"), cutsceneMap);
  collectRecipeAcquisitionSources(
    fiddle,
    { recipes: context, requirements },
    {
      animalCosmeticSources: new AnimalCosmeticSourceAccumulator(),
      cosmeticSources: new SourceAccumulator("cosmetics"),
      itemSources: new SourceAccumulator("items"),
      petCosmeticSources: new SourceAccumulator("petCosmetics"),
    },
  );
  for (const recipeId of recordKeys(recipes)) {
    recipes[recipeId].sources = context.sources.get(recipeId);
  }
};

interface RecipeExtractionContext {
  sharedDiagnostics?: PipelineDiagnostics;
  sharedSources?: SourceAccumulator<"recipes">;
}

/**
 * Extracts recipe identity, names, & native defaults. In assembly, pass the shared accumulator
 * and collect acquisition after this function. Standalone callers use the same collectors here.
 */
const extractRecipes = (
  fiddle: ParsedGameData,
  cutsceneMap: CutsceneQuestMap = {},
  { sharedDiagnostics, sharedSources }: RecipeExtractionContext = {},
): {
  recipeIdByItemId: Map<string, RecipeId>;
  recipeMemberItems: Map<RecipeId, ItemId[]>;
  recipeNameSources: Record<RecipeId, RecipeNameSource>;
  recipes: Record<RecipeId, SourceDraft<Omit<Recipe, "stationId">>>;
} => {
  const diagnostics = sharedDiagnostics ?? new PipelineDiagnostics();
  const { grouped, itemIdToRecipeId } = groupRecipes(fiddle, diagnostics);

  const context = createRecipeAcquisitionContext(
    { grouped, itemIdToRecipeId },
    diagnostics,
    sharedSources,
  );

  const { recipeMemberItems, recipeNameSources, recipes } = buildRecipeDrafts(grouped, context);

  if (!sharedSources) {
    collectStandaloneRecipeSources({ cutsceneMap, fiddle }, context, recipes);
  }

  if (!sharedDiagnostics) {
    diagnostics.validate();
  }
  return {
    recipeIdByItemId: context.recipeIdByItemId,
    recipeMemberItems,
    recipeNameSources,
    recipes,
  };
};

const readRecipeFlag = (itemId: string, item: Record<string, unknown>): boolean | undefined => {
  const hasRecipe = Array.isArray(item.recipe) || typeof item.recipe_key === "string";
  const isDefault = optionalBoolean(item, "recipe_is_default") === true;

  if (!hasRecipe && isDefault) {
    console.log(
      `  Diagnostic: "${itemId}" has recipe_is_default but no recipe array or recipe_key — skipped`,
    );
    return;
  }

  if (!hasRecipe) {
    return;
  }
  return isDefault;
};

const collectRecipeEntries = (fiddle: ParsedGameData): RawRecipeEntry[] => {
  const entries: RawRecipeEntry[] = [];

  forEachItem(fiddle, (itemId, item, { subCategory: subCatKey }) => {
    if (subCatKey === "unreviewed_new_items") {
      return;
    }

    const isDefault = readRecipeFlag(itemId, item);
    if (isDefault === undefined) {
      return;
    }

    const recipeKey = optionalString(item, "recipe_key");
    const recipeId = recipeKey ?? itemId;
    const name = optionalString(item, "name") ?? itemId;

    entries.push({ isDefault, itemId, name, recipeId });
  });

  return entries;
};

const deriveBedRecipeName = (
  uniqueNames: string[],
  group: RawRecipeEntry[],
): RecipeNameSource | undefined => {
  const plainBed = uniqueNames.find(
    (name) =>
      name.endsWith(" Single Bed") || (name.endsWith(" Bed") && !name.endsWith(" Double Bed")),
  );
  const doubleBed = uniqueNames.find((name) => name.endsWith(" Double Bed"));
  if (hasText(plainBed) && hasText(doubleBed)) {
    const prefix = doubleBed.slice(0, -" Double Bed".length);
    const [representative] = group
      .filter(({ name }) => name === plainBed)
      .map(({ itemId }) => itemId)
      .toSorted(compareStrings);
    return { englishName: `${prefix} Bed`, itemId: toItemId(representative) };
  }
  return undefined;
};

const deriveRecipeNameSource = (recipeId: string, group: RawRecipeEntry[]): RecipeNameSource => {
  const uniqueNames = [...new Set(group.map((entry) => entry.name))].toSorted(compareStrings);
  if (uniqueNames.length === 1) {
    return {
      englishName: uniqueNames[0],
      itemId: toItemId(group.map(({ itemId }) => itemId).toSorted(compareStrings)[0]),
    };
  }

  if (uniqueNames.length === 2) {
    const bedName = deriveBedRecipeName(uniqueNames, group);
    if (bedName) {
      return bedName;
    }
  }

  throw new Error(
    `Recipe "${recipeId}" has ${uniqueNames.length} distinct presentation names: ${uniqueNames.join(", ")}`,
  );
};

const validateRecipeIdCollisions = (
  itemIdToRecipeId: Map<string, string>,
  grouped: Map<string, RawRecipeEntry[]>,
  diagnostics: PipelineDiagnostics,
): void => {
  const renamedRecipes = [...itemIdToRecipeId].filter(([itemId, recipeId]) => itemId !== recipeId);
  for (const [itemId, recipeId] of renamedRecipes) {
    if (grouped.has(itemId) && itemId !== recipeId) {
      diagnostics.add({
        fieldPath: `recipes.${itemId}`,
        kind: "recipe-id-collision",
        message: `item ID "${itemId}" is also a recipe key for a different group`,
        targetId: itemId,
      });
    }
  }
};

export { deriveRecipeLocaleNames, extractRecipes };
export type { RecipeNameSource };
