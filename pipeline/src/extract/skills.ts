import { LOCALE_CODES } from "#lib/types/locale.js";
import type { LocaleCode } from "#lib/types/locale.js";
import type { PerkId, PerkTier, Skill, SkillId, TrackerData } from "#lib/types/tracker-data.js";
import { hasText } from "#lib/utils/has-text.js";
import { recordFromKeys } from "#lib/utils/record.js";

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

const readSkillEntries = (fiddle: ParsedGameData): [string, Record<string, unknown>][] => {
  const skills = tableAt(fiddle, "skills");
  return tableEntries(skills);
};

const skillNameInput = (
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
const extractSkills = (
  fiddle: ParsedGameData,
  localizer: Localizer,
): {
  localeNames: Record<LocaleCode, Record<SkillId, string>>;
  perkLocaleNames: Record<LocaleCode, Record<PerkId, string>>;
  perkTierLevels: TrackerData["perkTierLevels"];
  skills: TrackerData["skills"];
} => {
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

  const category = tableAt(skillMenus, "defaults", "category");
  const rawLevels =
    category?.level_requirements === undefined
      ? []
      : expectNumberArray(category.level_requirements, {
          fieldPath: "skill_menu.defaults.category.level_requirements",
          sourcePath: sourceFileFor(fiddle, "ui.skill_menu.defaults"),
        });
  const [first = 0, second = 0, third = 0, fourth = 0, fifth = 0] = rawLevels;
  const perkTierLevels: TrackerData["perkTierLevels"] = [first, second, third, fourth, fifth];

  const perksData = tableAt(fiddle, "perks");

  const skills: Record<SkillId, Skill> = {};
  for (const [id, skill] of readSkillEntries(fiddle)) {
    const nameInput = skillNameInput(fiddle, id, skill);
    const perkTiers = buildPerkTiers(id, skillMenus, perksData, localizer, perkLocaleNames);
    skills[toSkillId(id)] = { perkTiers };

    const { values } = localizer.localizeField(nameInput);
    for (const locale of LOCALE_CODES) {
      localeNames[locale][toSkillId(id)] = values[locale];
    }
  }

  const totalPerks = Object.values(skills).reduce(
    (total, skill) =>
      total + skill.perkTiers.reduce((count, tier) => count + Object.keys(tier).length, 0),
    0,
  );
  console.log(`  Skills: ${Object.keys(skills).length}, ${totalPerks} perks`);
  return { localeNames, perkLocaleNames, perkTierLevels, skills };
};

const buildPerkTiers = (
  skillId: string,
  skillMenus: Record<string, unknown> | undefined,
  perksData: Record<string, unknown> | undefined,
  localizer: Localizer,
  perkLocaleNames: Record<LocaleCode, Record<PerkId, string>>,
): [PerkTier, PerkTier, PerkTier, PerkTier, PerkTier] => {
  const tiers: [PerkTier, PerkTier, PerkTier, PerkTier, PerkTier] = [{}, {}, {}, {}, {}];
  const menu = tableAt(skillMenus, skillId);
  if (!menu) {
    return tiers;
  }

  for (let tierIdx = 0; tierIdx < tiers.length; tierIdx++) {
    const tierKey = `tier_${tierIdx + 1}`;
    const entries = Array.isArray(menu[tierKey]) ? (menu[tierKey] as unknown[]) : [];

    const addPerk = (entry: Record<string, unknown>): void => {
      const perkId = optionalString(entry, "perk");
      if (!hasText(perkId)) {
        return;
      }

      const perkData = tableAt(perksData, perkId);
      const name = optionalString(perkData, "name");
      if (!hasText(name)) {
        throw new Error(`Perk "${perkId}" found in skill menu but has no name in perks data`);
      }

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

  return tiers;
};

export { extractSkills, readSkillEntries, skillNameInput };
