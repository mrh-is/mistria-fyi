import { beforeEach, describe, expect, it, vi } from "vitest";

import type { GameLanguageCode } from "../localize/locale-codes.js";
import type { TranslationDirectory } from "../localize/localize.js";
import { createLocalizer } from "../localize/localize.js";
import { makeFiddle as makeFiddleBase, stubLocalizer } from "../test-helpers.js";
import { extractSkills } from "./skills.js";

const makeFiddle = (overrides: Record<string, unknown> = {}) =>
  makeFiddleBase({ perks: {}, skills: {}, ui: {}, ...overrides });
const readFrenchSkillCache = (
  key: "ui/skill_menu/archaeology/name",
  language: GameLanguageCode,
  directory: TranslationDirectory,
) =>
  directory === "source_caches" && language === "fra" ? new Map([[key, "Archaeology"]]) : new Map();

const readDriftedSkillName = (
  key: "ui/skill_menu/archaeology/name",
  _language: GameLanguageCode,
  directory: TranslationDirectory,
) => new Map([[key, directory === "source_caches" ? "Archeology" : "考古学"]]);

describe("extractSkills: tables & localized names", () => {
  const localizer = stubLocalizer((input, locale) =>
    locale === "ja" && input.id === "farming" ? "農業" : undefined,
  );

  beforeEach(() => {
    vi.spyOn(console, "log").mockReturnValue(undefined);
  });

  it.each([[0, "5"], "levels"])("rejects malformed skill thresholds: %j", (levelRequirements) => {
    const fiddle = makeFiddle({
      ui: { skill_menu: { defaults: { category: { level_requirements: levelRequirements } } } },
    });

    expect(() => extractSkills(fiddle, localizer)).toThrow(
      "skill_menu.defaults.category.level_requirements",
    );
  });

  it("returns empty defaults when skills data is absent", () => {
    const fiddle = makeFiddleBase({});
    const result = extractSkills(fiddle, localizer);

    expect(result.skills).toStrictEqual({});
    expect(result.perkTierLevels).toStrictEqual([0, 0, 0, 0, 0]);
  });

  it("rejects skills data that isn't a table", () => {
    expect(() => extractSkills(makeFiddle({ skills: "" }), localizer)).toThrow(
      "Expected record for skills",
    );
  });

  it("moves skill names from structural data into locale chunks", () => {
    const fiddle = makeFiddle({
      skills: {
        farming: { name: "Farming" },
        mining: { name: "Mining" },
      },
    });

    const result = extractSkills(fiddle, localizer);

    expect(result.skills).toStrictEqual({
      farming: { perkTiers: [{}, {}, {}, {}, {}] },
      mining: { perkTiers: [{}, {}, {}, {}, {}] },
    });
    expect(result.localeNames.en).toMatchObject({ farming: "Farming", mining: "Mining" });
    expect(result.localeNames.ja).toMatchObject({ farming: "農業", mining: "Mining" });
  });

  it("skips the default skill entry", () => {
    const fiddle = makeFiddle({
      skills: {
        combat: { name: "Combat" },
        default: { name: "Default" },
      },
    });

    const result = extractSkills(fiddle, localizer);

    expect(Object.keys(result.skills)).not.toContain("default");
    expect(Object.keys(result.skills)).toContain("combat");
  });

  it("rejects a skill without a source name", () => {
    const fiddle = makeFiddle({
      skills: {
        bug_catching: {},
      },
    });

    expect(() => extractSkills(fiddle, localizer)).toThrow(
      "Expected nonempty string for skills.bug_catching.name in skills.toml",
    );
  });
});

describe("extractSkills: reviewed names", () => {
  const localizer = stubLocalizer((input, locale) =>
    locale === "ja" && input.id === "farming" ? "農業" : undefined,
  );

  beforeEach(() => {
    vi.spyOn(console, "log").mockReturnValue(undefined);
  });

  it("uses the reviewed English name for a shipped skill whose data has no name", () => {
    const fiddle = makeFiddle({ skills: { archaeology: {} } });

    expect(extractSkills(fiddle, localizer).localeNames.en).toMatchObject({
      archaeology: "Archaeology",
    });
    expect(localizer.localizeField).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedEnglishValue: "Archaeology",
        id: "archaeology",
        requireEnglishSource: true,
      }),
    );
  });

  it("rejects a reviewed skill absent from every English source cache", () => {
    const fiddle = makeFiddle({ skills: { archaeology: {} } });
    const localizerWithoutSource = createLocalizer(() => new Map());

    expect(() => extractSkills(fiddle, localizerWithoutSource)).toThrow(
      'Missing English source cache for "ui/skill_menu/archaeology/name"',
    );
  });

  it("allows a reviewed skill when one source cache matches and beta locales are absent", () => {
    const fiddle = makeFiddle({ skills: { archaeology: {} } });
    const key = "ui/skill_menu/archaeology/name";
    const sparseLocalizer = createLocalizer((language, directory) =>
      readFrenchSkillCache(key, language, directory),
    );

    expect(extractSkills(fiddle, sparseLocalizer).localeNames.ja).toMatchObject({
      archaeology: "Archaeology",
    });
  });

  it("rejects a reviewed skill name that drifts from the game's English source cache", () => {
    const fiddle = makeFiddle({ skills: { archaeology: {} } });
    const key = "ui/skill_menu/archaeology/name";
    const localizerWithDrift = createLocalizer((entry1, directory) =>
      readDriftedSkillName(key, entry1, directory),
    );

    expect(() => extractSkills(fiddle, localizerWithDrift)).toThrow(
      `English localization mismatch for ordinal key "${key}"`,
    );
  });
});

describe("extractSkills: perk tier thresholds", () => {
  const localizer = stubLocalizer((input, locale) =>
    locale === "ja" && input.id === "farming" ? "農業" : undefined,
  );

  beforeEach(() => {
    vi.spyOn(console, "log").mockReturnValue(undefined);
  });

  it("extracts perkTierLevels from UI config", () => {
    const fiddle = makeFiddle({
      skills: {
        farming: { name: "Farming" },
      },
      ui: {
        skill_menu: {
          defaults: {
            category: {
              level_requirements: [0, 5, 15, 30, 50],
            },
          },
        },
      },
    });

    const result = extractSkills(fiddle, localizer);

    expect(result.perkTierLevels).toStrictEqual([0, 5, 15, 30, 50]);
  });

  it("defaults perkTierLevels to zeros when UI config is absent", () => {
    const fiddle = makeFiddle({
      skills: { farming: { name: "Farming" } },
    });

    const result = extractSkills(fiddle, localizer);

    expect(result.perkTierLevels).toStrictEqual([0, 0, 0, 0, 0]);
  });

  it("nests perks into tier arrays under each skill", () => {
    const fiddle = makeFiddle({
      perks: {
        green_thumb: { name: "Green Thumb" },
        harvest_moon: { name: "Harvest Moon" },
      },
      skills: {
        farming: { name: "Farming" },
      },
      ui: {
        skill_menu: {
          defaults: {
            category: { level_requirements: [0, 5, 15, 30, 50] },
          },
          farming: {
            tier_1: [{ perk: "green_thumb" }],
            tier_2: [{ perk: "harvest_moon" }],
          },
        },
      },
    });

    const result = extractSkills(fiddle, localizer);

    expect(result.skills).toStrictEqual({
      farming: {
        perkTiers: [{ green_thumb: {} }, { harvest_moon: {} }, {}, {}, {}],
      },
    });
  });
});

describe("extractSkills: perk records", () => {
  const localizer = stubLocalizer((input, locale) =>
    locale === "ja" && input.id === "farming" ? "農業" : undefined,
  );

  beforeEach(() => {
    vi.spyOn(console, "log").mockReturnValue(undefined);
  });

  it("throws when a perk referenced in skill menu has no name", () => {
    const fiddle = makeFiddle({
      perks: {
        nameless_perk: {},
      },
      skills: {
        farming: { name: "Farming" },
      },
      ui: {
        skill_menu: {
          farming: {
            tier_1: [{ perk: "nameless_perk" }],
          },
        },
      },
    });

    expect(() => extractSkills(fiddle, localizer)).toThrow(
      'Perk "nameless_perk" found in skill menu but has no name in perks data',
    );
  });

  it.each([
    ["the same tier", { farming: { tier_1: [{ perk: "shared" }, { perk: "shared" }] } }],
    ["the same skill", { farming: { tier_1: [{ perk: "shared" }], tier_4: [{ perk: "shared" }] } }],
    [
      "another skill",
      { farming: { tier_1: [{ perk: "shared" }] }, mining: { tier_2: [{ perk: "shared" }] } },
    ],
  ])("throws when a perk is listed again in %s", (_case, menus) => {
    const fiddle = makeFiddle({
      perks: { shared: { name: "Shared" } },
      skills: { farming: { name: "Farming" }, mining: { name: "Mining" } },
      ui: { skill_menu: menus },
    });

    expect(() => extractSkills(fiddle, localizer)).toThrow(
      'Perk "shared" is listed more than once in the skill tiers',
    );
  });

  it("handles multiple perks in the same tier", () => {
    const fiddle = makeFiddle({
      perks: {
        perk_a: { name: "Perk A" },
        perk_b: { name: "Perk B" },
      },
      skills: {
        mining: { name: "Mining" },
      },
      ui: {
        skill_menu: {
          mining: {
            tier_3: [{ perk: "perk_a" }, { perk: "perk_b" }],
          },
        },
      },
    });

    const result = extractSkills(fiddle, localizer);

    expect(result.skills).toStrictEqual({
      mining: {
        perkTiers: [{}, {}, { perk_a: {}, perk_b: {} }, {}, {}],
      },
    });
  });

  it("returns empty perkTiers when skill has no menu entry", () => {
    const fiddle = makeFiddle({
      skills: {
        fishing: { name: "Fishing" },
      },
    });

    const result = extractSkills(fiddle, localizer);

    expect(result.skills).toStrictEqual({
      fishing: {
        perkTiers: [{}, {}, {}, {}, {}],
      },
    });
  });

  it("skips non-object tier entries", () => {
    const fiddle = makeFiddle({
      perks: {
        real_perk: { name: "Real Perk" },
      },
      skills: {
        farming: { name: "Farming" },
      },
      ui: {
        skill_menu: {
          farming: {
            tier_1: ["not_an_object", null, { perk: "real_perk" }],
          },
        },
      },
    });

    const result = extractSkills(fiddle, localizer);

    expect(result.skills).toStrictEqual({
      farming: {
        perkTiers: [{ real_perk: {} }, {}, {}, {}, {}],
      },
    });
  });
});
