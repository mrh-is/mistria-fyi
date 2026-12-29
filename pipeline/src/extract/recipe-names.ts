import type { LocaleCode } from "#lib/types/locale.js";
import { LOCALE_CODES } from "#lib/types/locale.js";
import type { ItemId, RecipeId } from "#lib/types/tracker-data.js";
import { hasText } from "#lib/utils/has-text.js";
import { recordEntries, recordFromKeys } from "#lib/utils/record.js";

import { toItemId } from "../ids.js";
import { compareStrings } from "../ordering.js";
import type { RawRecipeEntry } from "./recipe-entries.js";

interface RecipeNameSource {
  readonly englishName: string;
  readonly itemId: ItemId;
}

const deriveRecipeLocaleNames = (
  sources: Readonly<Record<RecipeId, RecipeNameSource>>,
  itemLocaleNames: Readonly<Record<LocaleCode, Readonly<Record<ItemId, string>>>>,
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

const deriveBedRecipeName = (
  uniqueNames: readonly string[],
  group: readonly RawRecipeEntry[],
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

const deriveRecipeNameSource = (
  recipeId: string,
  group: readonly RawRecipeEntry[],
): RecipeNameSource => {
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

export { deriveRecipeLocaleNames, deriveRecipeNameSource };
export type { RecipeNameSource };
