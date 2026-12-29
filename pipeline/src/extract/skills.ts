import { LOCALE_CODES } from "#lib/types/locale.js";
import type { LocaleCode } from "#lib/types/locale.js";
import type { PerkId, PerkTier, Skill, SkillId, TrackerData } from "#lib/types/tracker-data.js";

import { expectNonEmptyString, expectNumberArray } from "../data-shapes.js";
import type { LocalizeFieldInput, Localizer } from "../localize/localize.js";
import { SKILL_ENGLISH_NAMES } from "../overrides/ordinal-names.js";
import { sourceFileFor } from "../parse/parse-fiddle.js";
import type { ParsedGameData } from "../parse/parse-fiddle.js";

// `skills.toml` in v1.0.5 has no name fields. These are the exact English source-cache values, checked
// against each locale's English baseline by expectedEnglishValue below.

export const readSkillEntries = (fiddle: ParsedGameData): [string, Record<string, unknown>][] => {
  const skills = fiddle.skills as Record<string, Record<string, unknown>> | undefined;
  return Object.entries(skills ?? {}).filter(([id]) => id !== "default");
};

export const skillNameInput = (
  fiddle: ParsedGameData,
  id: string,
  skill: Record<string, unknown>,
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

/**
 * Skill display names are localized from `ui/skill_menu/<skill-id>/name`, e.g.
 * `ui/skill_menu/farming/name = "農業"` in the Japanese translation table.
 */
export const extractSkills = (
  fiddle: ParsedGameData,
  localizer: Localizer,
): {
  localeNames: Record<LocaleCode, Record<SkillId, string>>;
  perkLocaleNames: Record<LocaleCode, Record<PerkId, string>>;
  perkTierLevels: TrackerData["perkTierLevels"];
  skills: TrackerData["skills"];
} => {
  const localeNames = Object.fromEntries(LOCALE_CODES.map((locale) => [locale, {}])) as Record<
    LocaleCode,
    Record<SkillId, string>
  >;
  const perkLocaleNames = Object.fromEntries(LOCALE_CODES.map((locale) => [locale, {}])) as Record<
    LocaleCode,
    Record<PerkId, string>
  >;
  if (!fiddle.skills) {
    return { localeNames, perkLocaleNames, perkTierLevels: [0, 0, 0, 0, 0], skills: {} };
  }

  const ui = fiddle.ui as Record<string, unknown> | undefined;
  const skillMenus = ui?.skill_menu as Record<string, Record<string, unknown>> | undefined;

  const defaults = skillMenus?.defaults;
  const category = defaults?.category as Record<string, unknown> | undefined;
  const rawLevels =
    category?.level_requirements === undefined
      ? []
      : expectNumberArray(category.level_requirements, {
          fieldPath: "skill_menu.defaults.category.level_requirements",
          sourcePath: sourceFileFor(fiddle, "ui.skill_menu.defaults"),
        });
  const perkTierLevels = [
    rawLevels[0] ?? 0,
    rawLevels[1] ?? 0,
    rawLevels[2] ?? 0,
    rawLevels[3] ?? 0,
    rawLevels[4] ?? 0,
  ] as TrackerData["perkTierLevels"];

  const perksData = fiddle.perks as Record<string, Record<string, unknown>> | undefined;

  const skills = {} as Record<SkillId, Skill>;
  for (const [id, skill] of readSkillEntries(fiddle)) {
    const nameInput = skillNameInput(fiddle, id, skill);
    const perkTiers = buildPerkTiers(id, skillMenus, perksData, localizer, perkLocaleNames);
    skills[id as SkillId] = { perkTiers };

    const { values } = localizer.localizeField(nameInput);
    for (const locale of LOCALE_CODES) {
      localeNames[locale][id as SkillId] = values[locale];
    }
  }

  const totalPerks = Object.values(skills).reduce(
    (n, s) => n + s.perkTiers.reduce((m, t) => m + Object.keys(t).length, 0),
    0,
  );
  console.log(`  Skills: ${Object.keys(skills).length}, ${totalPerks} perks`);
  return { localeNames, perkLocaleNames, perkTierLevels, skills };
};

const buildPerkTiers = (
  skillId: string,
  skillMenus: Record<string, Record<string, unknown>> | undefined,
  perksData: Record<string, Record<string, unknown>> | undefined,
  localizer: Localizer,
  perkLocaleNames: Record<LocaleCode, Record<PerkId, string>>,
): [PerkTier, PerkTier, PerkTier, PerkTier, PerkTier] => {
  const tiers: [PerkTier, PerkTier, PerkTier, PerkTier, PerkTier] = [{}, {}, {}, {}, {}];
  const menu = skillMenus?.[skillId];
  if (!menu) {
    return tiers;
  }

  for (let tierIdx = 0; tierIdx < 5; tierIdx++) {
    const tierKey = `tier_${tierIdx + 1}`;
    const entries = Array.isArray(menu[tierKey]) ? (menu[tierKey] as unknown[]) : [];

    for (const entry of entries) {
      if (typeof entry !== "object" || entry === null) {
        continue;
      }
      const perkId = (entry as Record<string, unknown>).perk as string | undefined;
      if (!perkId) {
        continue;
      }

      const perkData = perksData?.[perkId];
      const name = perkData?.name as string | undefined;
      if (!name) {
        throw new Error(`Perk "${perkId}" found in skill menu but has no name in perks data`);
      }

      tiers[tierIdx][perkId as PerkId] = {};
      const { values } = localizer.localizeField({
        category: "perks",
        classification: "localizable",
        englishValue: name,
        field: "name",
        id: perkId,
      });
      for (const locale of LOCALE_CODES) {
        perkLocaleNames[locale][perkId as PerkId] = values[locale];
      }
    }
  }

  return tiers;
};
