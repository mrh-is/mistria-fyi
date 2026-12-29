import type { LocaleCode } from "#lib/types/locale.js";
import type { MinesBiomeId, QuestType, StoreId } from "#lib/types/tracker-data.js";
/**
 * English-only grammar for names the game stores without articles or with long request prefixes.
 * Every helper takes the locale explicitly & returns its input unchanged for any other locale, so
 * call sites never need their own `locale === "en"` guard; other locales' messages carry their
 * own articles.
 */
import { requireBiome, requireEntry } from "#lib/utils/format.js";
import type { BaseSegmentLookups } from "#lib/utils/format.js";

const DEFINITE_ARTICLE = "The ";

/** Shortens repetitive English quest name prefixes; other locales' names are shown as-is. */
const displayQuestName = (name: string, questType: QuestType, locale: LocaleCode): string => {
  if (locale !== "en") {
    return name;
  }
  if (questType === "fetch") {
    // "Request for a {item}" / "Request for {item}" → "{item}"
    // "Important Request for a Moon Fruit" → "Moon Fruit (Important)"
    if (name.startsWith("Important ")) {
      return `${name.replace(/^Important Request [Ff]or (?:an? )?/u, "")} (Important)`;
    }
    return name.replace(/^Request [Ff]or (?:an? )?/u, "");
  }
  if (questType === "crown") {
    // "Crown Request: {item}" or "Crown Request {item}" → "{item}"
    return name.replace(/^Crown Request:?\s*/u, "");
  }
  return name;
};

/** The biome name with English's definite article ("the Tide Caverns"); other locales as-is. */
const formatBiomeName = (
  biomeId: MinesBiomeId,
  biomes: BaseSegmentLookups["biomes"],
  locale: LocaleCode,
): string => {
  const biome = requireBiome(biomeId, biomes);
  if (locale !== "en") {
    return biome.name;
  }
  if (biome.name.startsWith(DEFINITE_ARTICLE)) {
    return `the ${biome.name.slice(DEFINITE_ARTICLE.length)}`;
  }
  return `the ${biome.name}`;
};

/**
 * Stores whose English name reads as a common noun and takes “the” (“the General Store”);
 * possessive & personal stalls (“Merri's Stall”) don't. The pipeline throws on a store it hasn't
 * reviewed (`KNOWN_STORES` in `pipeline/src/overrides/game-facts.ts`), so a new one lands here.
 */
const STORES_WITH_ARTICLE: ReadonlySet<string> = new Set([
  "blacksmith",
  "carpenter",
  "general",
  "inn",
  "terithia",
]);

/** The store name with English's definite article where the store takes one; others as-is. */
const formatStoreName = (
  storeId: StoreId,
  stores: Readonly<Partial<Record<StoreId, { readonly name: string }>>>,
  locale: LocaleCode,
): string => {
  const { name } = requireEntry(stores, storeId, "stores");
  return locale === "en" && STORES_WITH_ARTICLE.has(storeId) ? `the ${name}` : name;
};

/** English prefixes "a"/"an"; other locales' messages handle articles themselves. */
const withIndefiniteArticle = (name: string, locale: LocaleCode): string => {
  if (locale !== "en") {
    return name;
  }
  const firstChar = name.charAt(0).toLowerCase();
  const article = "aeiou".includes(firstChar) ? "an" : "a";
  return `${article} ${name}`;
};

/** Drops a leading "The " in English, where the message supplies the article ("the The"). */
const withoutDefiniteArticle = (name: string, locale: LocaleCode): string =>
  locale === "en" && name.startsWith(DEFINITE_ARTICLE) ? name.slice(DEFINITE_ARTICLE.length) : name;

export {
  displayQuestName,
  formatBiomeName,
  formatStoreName,
  withIndefiniteArticle,
  withoutDefiniteArticle,
};
