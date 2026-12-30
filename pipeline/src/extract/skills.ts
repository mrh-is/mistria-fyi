import { LOCALE_CODES } from "#lib/types/locale.js";
import type { LocaleCode } from "#lib/types/locale.js";
import type { PerkId, PerkTier, Skill, SkillId, TrackerData } from "#lib/types/tracker-data.js";
import { hasText } from "#lib/utils/has-text.js";
import type { Mutable, Stateful } from "#lib/utils/mutable.js";
import { hasKey, recordFromKeys } from "#lib/utils/record.js";

import {
  expectNonEmptyString,
  expectNumberArray,
  optionalString,
  tableAt,
  tableEntries,
  tablesIn,
} from "../data-shapes.js";
import { toPerkId, toSkillId } from "../ids.js";
import type { LocalizeFieldInput, Localizer } from "../localize/localize.js";
import { SKILL_ENGLISH_NAMES } from "../overrides/ordinal-names.js";
import { sourceFileFor } from "../parse/parse-fiddle.js";
import type { ParsedGameData } from "../parse/parse-fiddle.js";

// `skills.toml` in v1.0.5 has no name fields. These are the exact English source-cache values, checked
// against each locale's English baseline by expectedEnglishValue below.

const readSkillEntries = (fiddle: ParsedGameData): ReturnType<typeof tableEntries> => {
  const skills = tableAt(fiddle, "skills");
  return tableEntries(skills);
};

const skillNameInput = (
  fiddle: ParsedGameData,
  id: string,
  skill: Readonly<Record<string, unknown>>,
): LocalizeFieldInput => {
  const reviewedName = skill.name === undefined ? SKILL_ENGLISH_NAMES[id] : undefined;
  const name = expectNonEmptyString(skill.name ?? reviewedName, {
    entityId: `skills.${id}`,
    fieldPath: "name",
    sourcePath: sourceFileFor(fiddle, `skills.${id}`),
  });
  return {
    category: "ui/skill_menu",
    classification: "localizable",
    englishValue: name,
    expectedEnglishValue: name,
    field: "name",
    id,
    requireEnglishSource: reviewedName !== undefined,
  };
};

interface SkillExtraction {
  readonly localeNames: Mutable<Record<LocaleCode, Record<SkillId, string>>>;
  readonly perkLocaleNames: Mutable<Record<LocaleCode, Record<PerkId, string>>>;
  readonly perkTierLevels: TrackerData["perkTierLevels"];
  readonly skills: Stateful<TrackerData["skills"]>;
}

const readPerkTierLevels = (
  fiddle: ParsedGameData,
  skillMenus: ReturnType<typeof tableAt>,
): TrackerData["perkTierLevels"] => {
  const category = tableAt(skillMenus, "defaults", "category");
  const rawLevels =
    category?.level_requirements === undefined
      ? []
      : expectNumberArray(category.level_requirements, {
          fieldPath: "skill_menu.defaults.category.level_requirements",
          sourcePath: sourceFileFor(fiddle, "ui.skill_menu.defaults"),
        });
  const [first = 0, second = 0, third = 0, fourth = 0, fifth = 0] = rawLevels;
  return [first, second, third, fourth, fifth];
};

const addSkill = (
  [id, skill]: readonly [string, Readonly<Record<string, unknown>>],
  {
    fiddle,
    skillMenus,
    perksData,
    localizer,
  }: Readonly<{
    fiddle: ParsedGameData;
    localizer: Localizer;
    perksData: ReturnType<typeof tableAt>;
    skillMenus: ReturnType<typeof tableAt>;
  }>,
  { localeNames, perkLocaleNames, skills }: Omit<SkillExtraction, "perkTierLevels">,
): void => {
  const nameInput = skillNameInput(fiddle, id, skill);
  const perkTiers = buildPerkTiers(id, { perksData, skillMenus }, { localizer, perkLocaleNames });
  skills[toSkillId(id)] = { perkTiers };

  const { values } = localizer.localizeField(nameInput);
  for (const locale of LOCALE_CODES) {
    localeNames[locale][toSkillId(id)] = values[locale];
  }
};

const collectSkills = (
  {
    fiddle,
    skillMenus,
  }: Readonly<{ fiddle: ParsedGameData; skillMenus: ReturnType<typeof tableAt> }>,
  localizer: Localizer,
  { localeNames, perkLocaleNames }: Pick<SkillExtraction, "localeNames" | "perkLocaleNames">,
): SkillExtraction["skills"] => {
  const perksData = tableAt(fiddle, "perks");

  const skills: Record<SkillId, Skill> = {};
  for (const [id, skill] of readSkillEntries(fiddle)) {
    addSkill(
      [id, skill],
      { fiddle, localizer, perksData, skillMenus },
      { localeNames, perkLocaleNames, skills },
    );
  }
  return skills;
};

const logSkillCounts = (skills: SkillExtraction["skills"]): void => {
  const totalPerks = Object.values(skills).reduce(
    (total, skill) =>
      total + skill.perkTiers.reduce((count, tier) => count + Object.keys(tier).length, 0),
    0,
  );
  console.log(`  Skills: ${Object.keys(skills).length}, ${totalPerks} perks`);
};

/**
 * Skill display names are localized from `ui/skill_menu/<skill-id>/name`, e.g.
 * `ui/skill_menu/farming/name = "農業"` in the Japanese translation table.
 */
const extractSkills = (fiddle: ParsedGameData, localizer: Localizer): SkillExtraction => {
  const localeNames = recordFromKeys<LocaleCode, Record<SkillId, string>>(LOCALE_CODES, () => ({}));
  const perkLocaleNames = recordFromKeys<LocaleCode, Record<PerkId, string>>(
    LOCALE_CODES,
    () => ({}),
  );
  if (!tableAt(fiddle, "skills")) {
    return { localeNames, perkLocaleNames, perkTierLevels: [0, 0, 0, 0, 0], skills: {} };
  }

  const ui = tableAt(fiddle, "ui");
  const skillMenus = tableAt(ui, "skill_menu");

  const perkTierLevels = readPerkTierLevels(fiddle, skillMenus);

  const skills = collectSkills({ fiddle, skillMenus }, localizer, { localeNames, perkLocaleNames });

  logSkillCounts(skills);
  return { localeNames, perkLocaleNames, perkTierLevels, skills };
};

const readPerkName = (perksData: ReturnType<typeof tableAt>, perkId: string): string => {
  const perkData = tableAt(perksData, perkId);
  const name = optionalString(perkData, "name");
  if (!hasText(name)) {
    throw new Error(`Perk "${perkId}" found in skill menu but has no name in perks data`);
  }
  return name;
};

const populatePerkTiers = (
  menu: Readonly<Record<string, unknown>>,
  tiers: readonly Stateful<PerkTier>[],
  {
    perksData,
    localizer,
    perkLocaleNames,
  }: Readonly<{
    localizer: Localizer;
    perkLocaleNames: SkillExtraction["perkLocaleNames"];
    perksData: ReturnType<typeof tableAt>;
  }>,
): void => {
  for (let tierIdx = 0; tierIdx < tiers.length; tierIdx++) {
    const tierKey = `tier_${tierIdx + 1}`;
    const entries = Array.isArray(menu[tierKey]) ? (menu[tierKey] as unknown[]) : [];

    const addPerk = (entry: Readonly<Record<string, unknown>>): void => {
      const perkId = optionalString(entry, "perk");
      if (!hasText(perkId)) {
        return;
      }

      // Every perk extracted so far already has a name here, whichever skill it belongs to.
      if (hasKey(perkLocaleNames.en, perkId)) {
        throw new Error(`Perk "${perkId}" is listed more than once in the skill tiers`);
      }

      const name = readPerkName(perksData, perkId);

      tiers[tierIdx][toPerkId(perkId)] = {};
      const { values } = localizer.localizeField({
        category: "perks",
        classification: "localizable",
        englishValue: name,
        field: "name",
        id: perkId,
      });
      for (const locale of LOCALE_CODES) {
        perkLocaleNames[locale][toPerkId(perkId)] = values[locale];
      }
    };
    for (const entry of tablesIn(entries)) {
      addPerk(entry);
    }
  }
};

interface PerkTables {
  readonly perksData: Readonly<Record<string, unknown>> | undefined;
  readonly skillMenus: Readonly<Record<string, unknown>> | undefined;
}

interface PerkLocalization {
  readonly localizer: Localizer;
  readonly perkLocaleNames: Mutable<Record<LocaleCode, Record<PerkId, string>>>;
}

const buildPerkTiers = (
  skillId: string,
  { skillMenus, perksData }: PerkTables,
  { localizer, perkLocaleNames }: PerkLocalization,
): [PerkTier, PerkTier, PerkTier, PerkTier, PerkTier] => {
  const tiers: [PerkTier, PerkTier, PerkTier, PerkTier, PerkTier] = [{}, {}, {}, {}, {}];
  const menu = tableAt(skillMenus, skillId);
  if (!menu) {
    return tiers;
  }

  populatePerkTiers(menu, tiers, { localizer, perkLocaleNames, perksData });

  return tiers;
};

export { extractSkills, readSkillEntries, skillNameInput };
