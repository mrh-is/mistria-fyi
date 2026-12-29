import { LOCALE_CODES } from "#lib/types/locale.js";
import type { LocaleCode } from "#lib/types/locale.js";
import { hasText } from "#lib/utils/has-text.js";
import type { Mutable } from "#lib/utils/mutable.js";
import { recordFromKeys, recordKeys } from "#lib/utils/record.js";

import { GAME_LANGUAGE_TO_LOCALE } from "./locale-codes.js";
import type { TranslationTableSource } from "./localize.js";

interface GameTermMatch {
  readonly key: string;
  readonly sourceDifferences: Readonly<Partial<Record<LocaleCode, string>>>;
  readonly text: Readonly<Record<LocaleCode, string | undefined>>;
}

const TARGET_LANGUAGES = recordKeys(GAME_LANGUAGE_TO_LOCALE).filter(
  (language) => language !== "eng",
);

const matchingEnglishTerms = (
  sources: readonly (readonly [string, ReturnType<TranslationTableSource>])[],
  needle: string,
) => {
  const englishByKey = new Map<string, string>();
  for (const [, source] of sources) {
    for (const [key, english] of source) {
      if (!englishByKey.has(key) && english.toLowerCase().includes(needle)) {
        englishByKey.set(key, english);
      }
    }
  }
  return englishByKey;
};

/** Searches the union of English source caches, then joins raw target strings by native key. */
export const searchGameTerms = (
  query: string,
  loadTable: TranslationTableSource,
): GameTermMatch[] => {
  const needle = query.trim().toLowerCase();
  if (!needle) {
    throw new Error("Pass an English word or phrase: pnpm run game-term -- cosmetic");
  }

  const sources = TARGET_LANGUAGES.map(
    (language) => [language, loadTable(language, "source_caches")] as const,
  );
  const englishByKey = matchingEnglishTerms(sources, needle);
  if (englishByKey.size === 0) {
    return [];
  }

  const tables = sources.map(([language, source]) => ({
    locale: GAME_LANGUAGE_TO_LOCALE[language],
    source,
    target: loadTable(language, "translations"),
  }));
  return [...englishByKey]
    .toSorted(([left], [right]) => (left < right ? -1 : Number(left > right)))
    .map(([key, english]) => {
      const text = recordFromKeys<LocaleCode, string | undefined>(
        LOCALE_CODES,
        (): undefined => undefined,
      );
      text.en = english;
      const sourceDifferences: Mutable<GameTermMatch["sourceDifferences"]> = {};
      for (const { locale, source, target } of tables) {
        const value = target.get(key);
        const cachedEnglish = source.get(key);
        text[locale] = hasText(value?.trim()) ? value : undefined;
        if (
          text[locale] !== undefined &&
          cachedEnglish !== undefined &&
          cachedEnglish !== english
        ) {
          sourceDifferences[locale] = cachedEnglish;
        }
      }
      return { key, sourceDifferences, text };
    });
};
