import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { parse } from "smol-toml";

import { LOCALE_CODES } from "#lib/types/locale.js";
import type { LocaleCode, LocaleManifest, LocaleStatus } from "#lib/types/locale.js";
import type { Mutable } from "#lib/utils/mutable.js";
import { hasKey, recordEntries, recordFromKeys } from "#lib/utils/record.js";

import { expectRecord } from "../data-shapes.js";
import { GAME_LANGUAGE_TO_LOCALE, readGameLanguages } from "./locale-codes.js";
import type { GameLanguageCode } from "./locale-codes.js";

/**
 * How a text field is treated for localization purposes:
 * - `localizable`: has (or derives) an l10n key and should be translated per locale.
 * - `structural`: not player-facing prose (an enum tag, an internal ID) and never translated —
 *   the English value is used for every locale.
 */
type FieldClassification = "localizable" | "structural";

interface LocalizeFieldInput {
  /** Category path, e.g. `"npcs"` or `"items/fish/bait_fish"`. */
  readonly category: string;
  readonly classification: FieldClassification;
  /** The value already present in the (English) source fiddle data. */
  readonly englishValue: string;
  /** Expected source name for ordinal paths; also checked against each locale’s English source cache. */
  readonly expectedEnglishValue?: string;
  /** Field name, e.g. `"name"`. Omit for keys with no field segment, such as `misc_local/<id>`. */
  readonly field?: string;
  readonly id: string;
  /** Set false when a bulk extractor emits its own deterministic aggregate fallback report. */
  readonly logMissing?: boolean;
  /** Require at least one game source cache to contain the expected English value. */
  readonly requireEnglishSource?: boolean;
}

interface LocalizeFieldResult {
  /** Locales where the derived/overridden key had no entry and fell back to English. */
  readonly fallbackLocales: Mutable<LocaleCode[]>;
  /** The localized string for every {@link LocaleCode}, always including `"en"`. */
  readonly values: Mutable<Record<LocaleCode, string>>;
}

/** Which `localization/` directory a translation table comes from. */
type TranslationDirectory = "source_caches" | "translations";

/**
 * Supplies one game language's key-to-string table. {@link createLocalizer} memoizes each table, so
 * a source may read from disk on every call.
 */
type TranslationTableSource = (
  gameLanguage: GameLanguageCode,
  directory: TranslationDirectory,
) => ReadonlyMap<string, string>;

/**
 * Resolves text fields to every {@link LocaleCode}. Extractors receive one instead of an assets
 * path, so tests inject in-memory tables rather than mocking this module.
 */
interface Localizer {
  readonly localizeField: (input: LocalizeFieldInput) => LocalizeFieldResult;
}

type TableLoader = (
  gameLanguage: GameLanguageCode,
  directory?: TranslationDirectory,
) => ReadonlyMap<string, string>;

interface LocalizerOptions {
  /**
   * Whether the release ships `localization/source_caches/`, the English each translation was made
   * from. Without them (from 1.0.9), translations are used as the game ships them, and only the
   * expected English of ordinal keys is checked, against the fiddle data.
   */
  readonly sourceCaches?: boolean;
}

/** The first release that shipped no `localization/source_caches/`. */
const FIRST_RELEASE_WITHOUT_SOURCE_CACHES = "1.0.9";

/** Whether `version` (X.Y.Z) predates 1.0.9, so its assets must include English source caches. */
const releaseShipsSourceCaches = (version: string): boolean => {
  const parts = version.split(".").map(Number);
  const first = FIRST_RELEASE_WITHOUT_SOURCE_CACHES.split(".").map(Number);
  for (let index = 0; index < first.length; index++) {
    const difference = (parts[index] ?? 0) - (first[index] ?? 0);
    if (difference !== 0) {
      return difference < 0;
    }
  }
  return false;
};

/**
 * A {@link Localizer} reading `<assetsDir>/localization/<directory>/<language>.meta.toml`. Given the
 * game version, it fails when a release that shipped source caches is missing them, so an
 * incomplete copy never skips the English baseline check.
 */
const createAssetsLocalizer = (assetsDir: string, gameVersion?: string): Localizer => {
  const sourceCachesDir = join(assetsDir, "localization", "source_caches");
  const sourceCaches = existsSync(sourceCachesDir);
  if (!sourceCaches && gameVersion !== undefined && releaseShipsSourceCaches(gameVersion)) {
    throw new Error(
      `Missing ${sourceCachesDir}: game ${gameVersion} shipped English source caches, so this copy is incomplete.`,
    );
  }
  if (!sourceCaches) {
    console.log(
      "  Localization: no source_caches/ in this release; translations aren't checked against their English baseline",
    );
  }
  return createLocalizer(
    (gameLanguage, directory) => readTranslationTable(assetsDir, gameLanguage, directory),
    { sourceCaches },
  );
};

/** A {@link Localizer} over any table source, memoizing each table it loads. */
const createLocalizer = (
  source: TranslationTableSource,
  { sourceCaches = true }: LocalizerOptions = {},
): Localizer => {
  const cache = new Map<string, ReadonlyMap<string, string>>();
  const loadTable: TableLoader = (gameLanguage, directory = "translations") => {
    const cacheKey = `${directory} ${gameLanguage}`;
    const cached = cache.get(cacheKey);
    if (cached) {
      return cached;
    }
    const table = source(gameLanguage, directory);
    cache.set(cacheKey, table);
    return table;
  };
  return { localizeField: (input) => localizeField(loadTable, input, sourceCaches) };
};

/** Generates the `locales.json` manifest from `l10n.meta.toml`'s per-language fields. */
const generateLocaleManifest = (assetsDir: string): LocaleManifest => {
  const languages = readGameLanguages(assetsDir);

  return Object.entries(languages).map(([gameLanguage, meta]) => {
    if (!hasKey(GAME_LANGUAGE_TO_LOCALE, gameLanguage)) {
      throw new Error(`No locale is mapped for game language "${gameLanguage}"`);
    }
    const tag = GAME_LANGUAGE_TO_LOCALE[gameLanguage];
    // The game tags every language but English as beta in its settings menu (`key != "eng"` in
    // SettingsMenu.gml). 1.0.9 dropped the `ship` flag that used to say the same thing.
    const status: LocaleStatus = gameLanguage === "eng" ? "stable" : "beta";
    return {
      displayName: meta.displayName,
      infusion: meta.infusion,
      status,
      tag,
    };
  });
};

const assertEnglishBaseline = (input: LocalizeFieldInput, key: string): void => {
  if (
    input.expectedEnglishValue !== undefined &&
    input.englishValue !== input.expectedEnglishValue
  ) {
    throw new Error(
      `English localization mismatch for ordinal key "${key}": expected "${input.expectedEnglishValue}", got "${input.englishValue}"`,
    );
  }

  if (input.requireEnglishSource === true && input.expectedEnglishValue === undefined) {
    throw new Error(`Missing expected English value for source-backed key "${key}"`);
  }
};

const checkEnglishSource = (
  sourceEnglish: string | undefined,
  table: ReturnType<TableLoader>,
  {
    key,
    gameLanguage,
    expected,
  }: Readonly<{ expected: string; gameLanguage: GameLanguageCode; key: string }>,
): boolean => {
  // A wholly absent beta entry can still fall back to English. A translation requires its
  // matching English baseline, and an existing baseline must never describe another ordinal.
  if ((sourceEnglish !== undefined || table.has(key)) && sourceEnglish !== expected) {
    throw new Error(
      `English localization mismatch for ordinal key "${key}" in ${gameLanguage}: expected "${expected}", got ${JSON.stringify(sourceEnglish)}`,
    );
  }
  return sourceEnglish !== undefined;
};

const recordLocalizedField = (
  translated: string | undefined,
  {
    key,
    locale,
    logMissing,
  }: Readonly<{ key: string; locale: LocaleCode; logMissing: LocalizeFieldInput["logMissing"] }>,
  { fallbackLocales, values }: LocalizeFieldResult,
): void => {
  if (translated === undefined) {
    if (logMissing !== false) {
      console.log(
        `  Localization: missing "${key}" for locale "${locale}", falling back to English`,
      );
    }
    fallbackLocales.push(locale);
  } else {
    values[locale] = translated;
  }
};

const applyTranslations = (
  loadTable: TableLoader,
  {
    input,
    key,
    sourceCaches,
  }: Readonly<{ input: LocalizeFieldInput; key: string; sourceCaches: boolean }>,
  { fallbackLocales, values }: LocalizeFieldResult,
): boolean => {
  let hasEnglishSource = false;
  const translatedLanguages = recordEntries(GAME_LANGUAGE_TO_LOCALE).filter(
    ([, locale]) => locale !== "en",
  );
  for (const [gameLanguage, locale] of translatedLanguages) {
    const table = loadTable(gameLanguage);
    if (sourceCaches && input.expectedEnglishValue !== undefined) {
      hasEnglishSource =
        checkEnglishSource(loadTable(gameLanguage, "source_caches").get(key), table, {
          expected: input.expectedEnglishValue,
          gameLanguage,
          key,
        }) || hasEnglishSource;
    }

    recordLocalizedField(
      table.get(key),
      { key, locale, logMissing: input.logMissing },
      { fallbackLocales, values },
    );
  }
  return hasEnglishSource;
};

/**
 * Resolves a single text field to its localized value in every {@link LocaleCode}, deriving the
 * l10n key and translating game language codes to BCP 47 tags along the way.
 *
 * Throws for ordinal English baselines that differ from the source cache, when the release has one.
 * A classified field whose key is simply absent from a beta locale’s
 * translation table is the normal, expected case — this logs and falls back to English rather
 * than throwing.
 */
const localizeField = (
  loadTable: TableLoader,
  input: LocalizeFieldInput,
  sourceCaches: boolean,
): LocalizeFieldResult => {
  const values = recordFromKeys<LocaleCode, string>(LOCALE_CODES, () => input.englishValue);
  const fallbackLocales: LocaleCode[] = [];

  if (input.classification === "structural") {
    return { fallbackLocales, values };
  }

  const key = deriveKey(input.category, input.id, input.field);

  assertEnglishBaseline(input, key);

  const hasEnglishSource = applyTranslations(
    loadTable,
    { input, key, sourceCaches },
    { fallbackLocales, values },
  );

  if (sourceCaches && input.requireEnglishSource === true && !hasEnglishSource) {
    throw new Error(`Missing English source cache for "${key}"`);
  }

  return { fallbackLocales, values };
};

const deriveKey = (category: string, id: string, field?: string): string =>
  field === undefined ? `${category}/${id}` : `${category}/${id}/${field}`;

const readTranslationTable = (
  assetsDir: string,
  gameLanguage: GameLanguageCode,
  directory: TranslationDirectory,
): ReadonlyMap<string, string> => {
  const path = join(assetsDir, "localization", directory, `${gameLanguage}.meta.toml`);
  const properties = expectRecord(parse(readFileSync(path, "utf8")).asset_properties, {
    fieldPath: "asset_properties",
    sourcePath: path,
  });

  const table = new Map<string, string>();
  for (const [key, value] of Object.entries(properties)) {
    if (typeof value === "string") {
      table.set(key, value);
    }
  }
  return table;
};

export {
  createAssetsLocalizer,
  createLocalizer,
  deriveKey,
  FIRST_RELEASE_WITHOUT_SOURCE_CACHES,
  generateLocaleManifest,
  readTranslationTable,
  releaseShipsSourceCaches,
};
export type {
  FieldClassification,
  LocalizeFieldInput,
  LocalizeFieldResult,
  Localizer,
  LocalizerOptions,
  TranslationDirectory,
  TranslationTableSource,
};
