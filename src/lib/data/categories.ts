import type { Path } from "$app/types";

import { getName, nameCollator } from "#lib/data/names.js";
import { CATEGORIES, CATEGORY_KEYS } from "#lib/engine/categories.js";
import type { CategoryKey } from "#lib/engine/categories.js";
import { inLocale } from "#lib/i18n/locale-runtime.js";
import type { LocaleCode } from "#lib/types/locale.js";

interface CategoryInfo {
  readonly color: string;
  readonly description: string;
  readonly href: Path;
  readonly name: string;
}

/**
 * Localized labels for the engine's category registry (`engine/categories.ts`), which can't import
 * messages. Category names are the game's own words wherever it has one (the `ui` chunk, awaited by the
 * root layout); only concepts the game never labels on their own fall back to MFG's messages.
 */
const CATEGORY_NAMES: Record<CategoryKey, (locale: LocaleCode) => string> = {
  almanac: (locale) => getName("ui", "almanac", locale),
  animals: (locale) => getName("ui", "animals", locale),
  cosmetics: () => "Cosmetics",
  mines: () => "Mines",
  museum: (locale) => getName("ui", "museum", locale),
  quests: () => "Quests",
  recipes: () => "Recipes",
  renown: (locale) => getName("ui", "renown", locale),
  skills: (locale) => getName("ui", "skills", locale),
  villagers: (locale) => getName("ui", "villagers", locale),
};

const CATEGORY_DESCRIPTIONS: Record<CategoryKey, (locale: LocaleCode) => string> = {
  almanac: () => "Crops, fish, forage, & more",
  animals: () => "Breeds, variants, & cosmetics",
  cosmetics: () => "Wardrobe & appearance",
  mines: () => "Floors & spells",
  museum: () => "Collections & donations",
  quests: () => "Story & requests",
  recipes: () => "Cooking & crafting",
  renown: (locale) => getName("ui", "town_rank", locale),
  skills: (locale) => getName("ui", "skill_levels", locale),
  villagers: () => "Friendship & relationships",
};

/** A category's color as a CSS `var()` reference; the one lookup that needs no locale. */
const categoryColor = <Key extends CategoryKey>(key: Key): `var(--color-category-${Key})` =>
  `var(--color-category-${key})`;

/** Lookup a single category by key. */
const categoryForKey = (key: CategoryKey, locale: LocaleCode): CategoryInfo =>
  inLocale(locale, () => ({
    color: categoryColor(key),
    description: CATEGORY_DESCRIPTIONS[key](locale),
    href: CATEGORIES[key].route,
    name: CATEGORY_NAMES[key](locale),
  }));

/** Look up a category key from its public route. */
const categoryKeyForPathname = (pathname: string): CategoryKey | undefined =>
  CATEGORY_KEYS.find((key) => `/${CATEGORIES[key].route}` === pathname);

/** Display name for a category, or the raw key when it isn't a known category. */
const categoryNameForKey = (key: string, locale: LocaleCode): string =>
  isCategoryKey(key) ? inLocale(locale, () => CATEGORY_NAMES[key](locale)) : key;

const sortCategoryKeysByName = (keys: readonly CategoryKey[], locale: LocaleCode): CategoryKey[] =>
  [...keys].toSorted((left, right) => {
    const nameOrder = nameCollator(locale).compare(
      categoryNameForKey(left, locale),
      categoryNameForKey(right, locale),
    );
    return nameOrder === 0 ? left.localeCompare(right) : nameOrder;
  });

const isCategoryKey = (key: string): key is CategoryKey =>
  (CATEGORY_KEYS as readonly string[]).includes(key);

export {
  categoryColor,
  categoryForKey,
  categoryKeyForPathname,
  categoryNameForKey,
  sortCategoryKeysByName,
};
export type { CategoryInfo };
