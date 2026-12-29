import { readFileSync } from "node:fs";
import { join } from "node:path";

import { parse } from "smol-toml";

import { LOCALE_CODES } from "#lib/types/locale.js";
import type { InfusionFormat, LocaleCode } from "#lib/types/locale.js";

import { expectOneOf, expectRecord, expectString } from "../data-shapes.js";

const assertLocaleCoverage = (): void => {
  const mappedLocales = new Set(Object.values(GAME_LANGUAGE_TO_LOCALE));
  const missingLocales = LOCALE_CODES.filter((locale) => !mappedLocales.has(locale));
  if (missingLocales.length > 0) {
    throw new Error(
      `LOCALE_CODES has locale(s) no game language maps to: ${missingLocales.join(", ")}`,
    );
  }
};

/**
 * The game's own internal language codes, as they appear in `l10n.meta.toml` and as the filename
 * stem of each `translations/<code>.meta.toml` file. Never imported by app code — the app only
 * ever sees the translated {@link LocaleCode} tags.
 */
type GameLanguageCode = "eng" | "fra" | "jpn" | "kor" | "rus" | "spa" | "zh-Hans" | "zh-Hant";

/** The one place game language codes map to the BCP 47 tags the app uses. */
const GAME_LANGUAGE_TO_LOCALE: Readonly<Record<GameLanguageCode, LocaleCode>> = {
  eng: "en",
  fra: "fr",
  jpn: "ja",
  kor: "ko",
  rus: "ru",
  spa: "es",
  "zh-Hans": "zh-Hans",
  "zh-Hant": "zh-Hant",
};

const INFUSION_ORDERS = ["Adjective", "Noun"] as const satisfies readonly InfusionFormat["order"][];

interface GameLanguageMeta {
  readonly displayName: string;
  readonly infusion: InfusionFormat;
}

/**
 * Throws if `l10n.meta.toml` lists a game language code {@link GAME_LANGUAGE_TO_LOCALE} doesn't
 * know how to map, or if the map has stale entries the game no longer ships — guards against the
 * game silently adding (or removing) a language this pipeline hasn't been updated for.
 */
const assertGameLanguageMapExhaustive = (assetsDir: string): void => {
  const actual = new Set(Object.keys(readGameLanguages(assetsDir)));
  const known = new Set(Object.keys(GAME_LANGUAGE_TO_LOCALE));

  const unmapped = [...actual].filter((code) => !known.has(code));
  if (unmapped.length > 0) {
    throw new Error(
      `l10n.meta.toml lists game language(s) not in GAME_LANGUAGE_TO_LOCALE: ${unmapped.join(", ")}`,
    );
  }

  const stale = [...known].filter((code) => !actual.has(code));
  if (stale.length > 0) {
    throw new Error(
      `GAME_LANGUAGE_TO_LOCALE has stale entries no longer in l10n.meta.toml: ${stale.join(", ")}`,
    );
  }

  assertLocaleCoverage();
};

/**
 * Reads `l10n.meta.toml`'s `display_name`, `infusion_order`, and `infusion_space` fields,
 * keyed by game language code.
 */
const readGameLanguages = (assetsDir: string): Record<string, GameLanguageMeta> => {
  const path = join(assetsDir, "localization", "l10n.meta.toml");
  const properties = expectRecord(parse(readFileSync(path, "utf8")).asset_properties, {
    fieldPath: "asset_properties",
    sourcePath: path,
  });
  const languages = expectRecord(properties.languages, {
    fieldPath: "languages",
    sourcePath: path,
  });
  const result: Record<string, GameLanguageMeta> = {};
  for (const [code, rawMeta] of Object.entries(languages)) {
    const meta = expectRecord(rawMeta, { fieldPath: code, sourcePath: path });
    const text = (fieldPath: string): string =>
      expectString(meta[fieldPath], { entityId: code, fieldPath, sourcePath: path });
    result[code] = {
      displayName: text("display_name"),
      infusion: {
        order: expectOneOf(INFUSION_ORDERS, meta.infusion_order, `${code}.infusion_order`),
        space: text("infusion_space"),
      },
    };
  }
  return result;
};

export { assertGameLanguageMapExhaustive, GAME_LANGUAGE_TO_LOCALE, readGameLanguages };
export type { GameLanguageCode, GameLanguageMeta };
