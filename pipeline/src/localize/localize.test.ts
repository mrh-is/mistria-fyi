import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createAssetsFixture, createMemoryLocalizer } from "../test-helpers.js";
import { GAME_LANGUAGE_TO_LOCALE } from "./locale-codes.js";
import type { GameLanguageCode } from "./locale-codes.js";
import { createAssetsLocalizer, createLocalizer, releaseShipsSourceCaches } from "./localize.js";
import type { LocalizeFieldInput } from "./localize.js";

const NON_ENGLISH_LANGUAGES = (Object.keys(GAME_LANGUAGE_TO_LOCALE) as GameLanguageCode[]).filter(
  (language) => language !== "eng",
);

const villagerName: LocalizeFieldInput = {
  category: "npcs",
  classification: "localizable",
  englishValue: "Balor",
  field: "name",
  id: "balor",
};

const setUp = () => {
  vi.spyOn(console, "log").mockReturnValue(undefined);
};

const tearDown = () => {
  vi.restoreAllMocks();
};

describe("localizer key derivation & fallback", () => {
  beforeEach(setUp);

  afterEach(tearDown);

  it("derives category/id/field keys and records locales that fall back to English", () => {
    const localizer = createMemoryLocalizer({
      translations: { jpn: { "npcs/balor/name": "バロル" }, spa: { "npcs/balor/name": "Balor" } },
    });

    const result = localizer.localizeField(villagerName);

    expect(result.values.en).toBe("Balor");
    expect(result.values.ja).toBe("バロル");
    expect(result.values.fr).toBe("Balor");
    expect(result.fallbackLocales).toStrictEqual(["fr", "ko", "ru", "zh-Hans", "zh-Hant"]);
  });

  it("derives a key without a field segment", () => {
    const localizer = createMemoryLocalizer({
      translations: { jpn: { "misc_local/crops": "作物" } },
    });

    const result = localizer.localizeField({
      category: "misc_local",
      classification: "localizable",
      englishValue: "Crops",
      id: "crops",
      logMissing: false,
    });

    expect(result.values.ja).toBe("作物");
  });

  it("logs each missing key unless the caller reports fallbacks itself", () => {
    const log = vi.spyOn(console, "log").mockReturnValue(undefined);
    const localizer = createMemoryLocalizer({});

    localizer.localizeField(villagerName);

    expect(log).toHaveBeenCalledTimes(NON_ENGLISH_LANGUAGES.length);

    log.mockClear();
    localizer.localizeField({ ...villagerName, logMissing: false });

    expect(log).not.toHaveBeenCalled();
  });

  it("uses the English value for every locale when the field is structural", () => {
    const source = vi.fn<() => Map<string, string>>(() => new Map<string, string>());
    const result = createLocalizer(source).localizeField({
      ...villagerName,
      classification: "structural",
    });

    expect(new Set(Object.values(result.values))).toStrictEqual(new Set(["Balor"]));
    expect(result.fallbackLocales).toStrictEqual([]);
    expect(source).not.toHaveBeenCalled();
  });

  it("loads each table from its source once", () => {
    const source = vi.fn<() => Map<string, string>>(() => new Map<string, string>());
    const localizer = createLocalizer(source);

    localizer.localizeField({ ...villagerName, logMissing: false });
    localizer.localizeField({ ...villagerName, id: "adeline", logMissing: false });

    expect(source).toHaveBeenCalledTimes(NON_ENGLISH_LANGUAGES.length);

    for (const language of NON_ENGLISH_LANGUAGES) {
      expect(source).toHaveBeenCalledWith(language, "translations");
    }
  });
});

const readFrenchHairCache = (
  english: string | undefined,
  hairKey: "ui/character_customization/hair/0/name",
): Record<string, string> => (english === undefined ? {} : { [hairKey]: english });

const readEnglishBaseline = (
  hasBaseline: boolean,
  hairKey: "ui/character_customization/hair/0/name",
  language: "fra" | "jpn" | "kor" | "rus" | "spa" | "zh-Hans" | "zh-Hant",
) => [language, hasBaseline ? { [hairKey]: "Short Hair" } : {}] as const;

describe("ordinal English localization guard", () => {
  beforeEach(setUp);

  afterEach(tearDown);

  const hairInput: LocalizeFieldInput = {
    category: "ui/character_customization/hair",
    classification: "localizable",
    englishValue: "Short Hair",
    expectedEnglishValue: "Short Hair",
    field: "name",
    id: "0",
    logMissing: false,
  };
  const hairKey = "ui/character_customization/hair/0/name";

  it("rejects a source value that differs from the expected English ordinal", () => {
    expect(() =>
      createMemoryLocalizer({}).localizeField({ ...hairInput, englishValue: "Medium Hair" }),
    ).toThrow(/English localization mismatch for ordinal key/u);
  });

  it.each(["Medium Hair", undefined])(
    "rejects a reordered or missing English baseline (%s)",
    (english) => {
      const localizer = createMemoryLocalizer({
        source_caches: { fra: readFrenchHairCache(english, hairKey) },
        translations: { fra: { [hairKey]: "Cheveux courts" } },
      });

      expect(() => localizer.localizeField(hairInput)).toThrow(/English localization mismatch/u);
    },
  );

  it.each([true, false])(
    "preserves beta fallback with matching or absent English baseline (%s)",
    (hasBaseline) => {
      const localizer = createMemoryLocalizer({
        source_caches: Object.fromEntries(
          NON_ENGLISH_LANGUAGES.map((language) =>
            readEnglishBaseline(hasBaseline, hairKey, language),
          ),
        ),
      });

      const result = localizer.localizeField(hairInput);

      expect(result.values.ja).toBe("Short Hair");
      expect(result.fallbackLocales).toHaveLength(NON_ENGLISH_LANGUAGES.length);
    },
  );
});

describe("a release without source caches", () => {
  beforeEach(setUp);

  afterEach(tearDown);

  const hairInput: LocalizeFieldInput = {
    category: "ui/character_customization/hair",
    classification: "localizable",
    englishValue: "Short Hair",
    expectedEnglishValue: "Short Hair",
    field: "name",
    id: "0",
    logMissing: false,
    requireEnglishSource: true,
  };
  const hairKey = "ui/character_customization/hair/0/name";
  const localizer = createLocalizer(
    (language, directory) => {
      if (directory === "source_caches") {
        throw new Error("source caches must not be read");
      }
      return new Map(language === "fra" ? [[hairKey, "Cheveux courts"]] : []);
    },
    { sourceCaches: false },
  );

  it("uses the game's translation without an English baseline", () => {
    const result = localizer.localizeField(hairInput);

    expect(result.values.fr).toBe("Cheveux courts");
    expect(result.fallbackLocales).not.toContain("fr");
  });

  it("still rejects fiddle English that differs from the expected ordinal", () => {
    expect(() => localizer.localizeField({ ...hairInput, englishValue: "Medium Hair" })).toThrow(
      /English localization mismatch for ordinal key/u,
    );
  });
});

const readJapaneseHairCache = (
  language: "fra" | "jpn" | "kor" | "rus" | "spa" | "zh-Hans" | "zh-Hant",
): [string, string] => [
  `../localization/translations/${language}.meta.toml`,
  language === "jpn"
    ? '[asset_properties]\n"npcs/balor/name" = "バロル"\n"npcs/balor/count" = 3'
    : "[asset_properties]",
];

describe(createAssetsLocalizer, () => {
  beforeEach(setUp);

  afterEach(tearDown);

  it("reads string entries from localization/<directory>/<language>.meta.toml", () => {
    const files = Object.fromEntries(
      NON_ENGLISH_LANGUAGES.map((entry) => readJapaneseHairCache(entry)),
    );
    const localizer = createAssetsLocalizer(createAssetsFixture(files));

    const result = localizer.localizeField({ ...villagerName, logMissing: false });

    expect(result.values.ja).toBe("バロル");
    expect(result.fallbackLocales).not.toContain("ja");
  });
});

describe("source caches by release", () => {
  beforeEach(setUp);

  afterEach(tearDown);

  it.each([
    ["1.0.8", true],
    ["0.14.2", true],
    ["1.0.9", false],
    ["1.1.0", false],
  ])("game %s ships source caches: %s", (version, expected) => {
    expect(releaseShipsSourceCaches(version)).toBe(expected);
  });

  it("rejects a pre-1.0.9 copy that lost its source caches", () => {
    const assetsDir = createAssetsFixture({ "../localization/translations/fra.meta.toml": "" });

    expect(() => createAssetsLocalizer(assetsDir, "1.0.8")).toThrow(
      /game 1\.0\.8 shipped English source caches/u,
    );
    expect(() => createAssetsLocalizer(assetsDir, "1.0.9")).not.toThrow();
  });
});
