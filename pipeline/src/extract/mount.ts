import type { Source } from "#lib/types/acquisition.js";
import { LOCALE_CODES } from "#lib/types/locale.js";
import type { LocaleCode } from "#lib/types/locale.js";
import type { Mount, MountAppearanceId, PerkId, QuestId } from "#lib/types/tracker-data.js";
import { recordFromKeys } from "#lib/utils/record.js";

import { projectRequirementExpressionToAvailability } from "../acquisition/requirement-projector.js";
import {
  expectArray,
  expectNonEmptyString,
  expectNumber,
  expectRecord,
  tableAt,
  tableEntries,
} from "../data-shapes.js";
import { toMountAppearanceId, toPerkId } from "../ids.js";
import type { Localizer } from "../localize/localize.js";
import { HORSE_STATUE_ESSENCE_COST, MOUNT_APPEARANCE_UNLOCKS } from "../overrides/game-facts.js";
import type { MountAppearanceUnlock } from "../overrides/game-facts.js";
import { sourceFileFor } from "../parse/parse-fiddle.js";
import type { ParsedGameData } from "../parse/parse-fiddle.js";
import { parseRequirements } from "../parse/requirements.js";
import type { RequirementContext } from "../parse/requirements.js";

interface MountExtraction {
  localeNames: Record<LocaleCode, Record<MountAppearanceId, string>>;
  mount: Mount;
  /** Mistmare perk names, merged into the perks locale chunk beside the skill perks. */
  perkLocaleNames: Record<LocaleCode, Record<PerkId, string>>;
}

/** The named requirement `obj_horse_statue.gml` checks before the statue appears. */
const HORSE_STATUE_REQUIREMENT = "repaired_horse_statue";

const requireHorseVariants = (fiddle: ParsedGameData): Record<string, unknown> => {
  const ranching = tableAt(fiddle, "ranching");
  const animals = tableAt(ranching, "animals");
  const variants = tableAt(animals, "horse", "variants");
  if (!variants) {
    throw new Error("ranching/animals/horse.toml has no variants; the mount needs them");
  }
  return variants;
};

const mountAppearanceUnlockSources = (
  requirementContext: RequirementContext,
): Record<MountAppearanceUnlock, Source> => {
  const horseStatueQuestId = horseStatueQuest(requirementContext);
  return {
    big_egg: { type: "chicken_statue", unlockCondition: "breed_all_chicken_tiers" },
    horse_statue: {
      cost: HORSE_STATUE_ESSENCE_COST,
      questId: horseStatueQuestId,
      type: "horse_statue",
    },
  };
};

const requireAppearanceUnlock = (id: string, sourcePath: string): MountAppearanceUnlock => {
  const unlock = Object.hasOwn(MOUNT_APPEARANCE_UNLOCKS, id)
    ? MOUNT_APPEARANCE_UNLOCKS[id]
    : undefined;
  if (!unlock) {
    throw new Error(
      `Unreviewed mount appearance "${id}" in ${sourcePath}; add its unlock to MOUNT_APPEARANCE_UNLOCK_ENTRIES`,
    );
  }
  return unlock;
};

const localizeAppearance = (
  {
    id,
    appearanceId,
    miscLocal,
    fiddle,
  }: {
    appearanceId: MountAppearanceId;
    fiddle: ParsedGameData;
    id: string;
    miscLocal: ReturnType<typeof tableAt>;
  },
  localizer: Localizer,
  localeNames: MountExtraction["localeNames"],
): void => {
  const englishValue = expectNonEmptyString(miscLocal?.[id], {
    entityId: `mount.appearances.${id}`,
    fieldPath: id,
    sourcePath: sourceFileFor(fiddle, "misc_local"),
  });
  const { values } = localizer.localizeField({
    category: "misc_local",
    classification: "localizable",
    englishValue,
    id,
  });
  for (const locale of LOCALE_CODES) {
    localeNames[locale][appearanceId] = values[locale];
  }
};

const collectMountAppearances = (
  {
    variants,
    sourcePath,
    unlockSources,
  }: {
    sourcePath: string;
    unlockSources: Record<MountAppearanceUnlock, Source>;
    variants: Record<string, unknown>;
  },
  {
    localizer,
    miscLocal,
    fiddle,
  }: { fiddle: ParsedGameData; localizer: Localizer; miscLocal: ReturnType<typeof tableAt> },
  {
    appearances,
    localeNames,
  }: { appearances: Mount["appearances"]; localeNames: MountExtraction["localeNames"] },
): void => {
  const unacquirableVariants = tableEntries(variants).filter(
    ([, variant]) => variant.acquirable === false,
  );
  for (const [id] of unacquirableVariants) {
    const unlock = requireAppearanceUnlock(id, sourcePath);
    const appearanceId = toMountAppearanceId(id);
    appearances[appearanceId] = { sources: [unlockSources[unlock]] };

    localizeAppearance({ appearanceId, fiddle, id, miscLocal }, localizer, localeNames);
  }
};

const extractMountAppearances = (
  {
    fiddle,
    requirementContext,
  }: { fiddle: ParsedGameData; requirementContext: RequirementContext },
  localizer: Localizer,
  localeNames: MountExtraction["localeNames"],
): Mount["appearances"] => {
  const variants = requireHorseVariants(fiddle);

  const miscLocal = tableAt(fiddle, "misc_local");
  const sourcePath = sourceFileFor(fiddle, "ranching.animals.horse");
  const unlockSources = mountAppearanceUnlockSources(requirementContext);

  const appearances: Mount["appearances"] = {};
  collectMountAppearances(
    { sourcePath, unlockSources, variants },
    { fiddle, localizer, miscLocal },
    { appearances, localeNames },
  );
  return appearances;
};

interface MountRequirements {
  requirementContext: RequirementContext;
  skillPerkIds: ReadonlySet<string>;
}

/**
 * The Mistmare's appearances are the horse variants the game marks `acquirable = false`: the
 * player never breeds them, and the mount menu lists them by ID (`AnimalMenu.gml`). Names come from
 * `misc_local/<id>`, as `create_default_mount` resolves them. Throws on an unreviewed appearance,
 * since its unlock lives in GML the pipeline can't read.
 */
const extractMount = (
  fiddle: ParsedGameData,
  localizer: Localizer,
  { requirementContext, skillPerkIds }: MountRequirements,
): MountExtraction => {
  const localeNames = recordFromKeys<LocaleCode, Record<MountAppearanceId, string>>(
    LOCALE_CODES,
    () => ({}),
  );
  const appearances = extractMountAppearances(
    { fiddle, requirementContext },
    localizer,
    localeNames,
  );

  const { perkLocaleNames, perks } = extractMountPerks(fiddle, localizer, {
    mountAppearanceId: horseStatueMount(appearances),
    skillPerkIds,
  });

  console.log(
    `  Mount: ${Object.keys(appearances).length} appearances, ${Object.keys(perks).length} perks`,
  );
  return { localeNames, mount: { appearances, perks }, perkLocaleNames };
};

/** The mount menu's only tier: the Horse Statue sells every Mistmare perk from the start. */
const MOUNT_PERK_TIER = "tier_1";

/**
 * The appearance the Horse Statue grants. `obj_horse_statue.gml` offers its perk menu
 * (`ShrineMenuVariant.Horse`) only once `ARI.mount` is set, so every perk needs this mount first.
 */
const horseStatueMount = (appearances: Mount["appearances"]): MountAppearanceId => {
  const mounts = Object.entries(appearances)
    .filter(([, { sources }]) => sources.some((source) => source.type === "horse_statue"))
    .map(([id]) => toMountAppearanceId(id));
  const [mount] = mounts;
  if (mounts.length !== 1 || !mount) {
    throw new Error(
      `Expected exactly one Horse Statue mount appearance to sell its perks, got ${JSON.stringify(mounts)}`,
    );
  }
  return mount;
};

const requireMountPerkMenu = (fiddle: ParsedGameData) => {
  const menu = tableAt(fiddle, "ui", "skill_menu", "mount");
  if (!menu) {
    throw new Error("ui/skill_menu/mount.toml is missing; the Mistmare's perks need it");
  }
  const sourcePath = sourceFileFor(fiddle, "ui.skill_menu.mount");
  for (const key of Object.keys(menu)) {
    if (key.startsWith("tier_") && key !== MOUNT_PERK_TIER) {
      throw new Error(`Unreviewed mount perk tier "${key}" in ${sourcePath}`);
    }
  }
  return { menu, sourcePath };
};

const readMountPerk = (
  [index, entry]: [number, unknown],
  {
    sourcePath,
    perks,
    skillPerkIds,
  }: { perks: Mount["perks"]; skillPerkIds: ReadonlySet<string>; sourcePath: string },
) => {
  const fieldPath = `${MOUNT_PERK_TIER}[${index}]`;
  const record = expectRecord(entry, { fieldPath, sourcePath });
  const perkId = toPerkId(
    expectNonEmptyString(record.perk, {
      fieldPath: `${fieldPath}.perk`,
      sourcePath,
    }),
  );
  if (Object.hasOwn(perks, perkId)) {
    throw new Error(`Duplicate mount perk "${perkId}" in ${sourcePath}`);
  }
  if (skillPerkIds.has(perkId)) {
    throw new Error(`Mount perk "${perkId}" is also a skill perk (${sourcePath})`);
  }
  return { perkId, record };
};

const localizeMountPerk = (
  perkId: PerkId,
  {
    perksData,
    fiddle,
    localizer,
  }: { fiddle: ParsedGameData; localizer: Localizer; perksData: ReturnType<typeof tableAt> },
  perkLocaleNames: MountExtraction["perkLocaleNames"],
): void => {
  const englishValue = expectNonEmptyString(tableAt(perksData, perkId)?.name, {
    entityId: `mount.perks.${perkId}`,
    fieldPath: "name",
    sourcePath: sourceFileFor(fiddle, "perks"),
  });
  const { values } = localizer.localizeField({
    category: "perks",
    classification: "localizable",
    englishValue,
    field: "name",
    id: perkId,
  });
  for (const locale of LOCALE_CODES) {
    perkLocaleNames[locale][perkId] = values[locale];
  }
};

const collectMountPerks = (
  { menu, sourcePath }: ReturnType<typeof requireMountPerkMenu>,
  {
    fiddle,
    localizer,
    mountAppearanceId,
    skillPerkIds,
  }: {
    fiddle: ParsedGameData;
    localizer: Localizer;
    mountAppearanceId: MountAppearanceId;
    skillPerkIds: ReadonlySet<string>;
  },
  perkLocaleNames: MountExtraction["perkLocaleNames"],
): Mount["perks"] => {
  const perksData = tableAt(fiddle, "perks");
  const perks: Mount["perks"] = {};
  const entries = expectArray(menu[MOUNT_PERK_TIER], {
    fieldPath: MOUNT_PERK_TIER,
    sourcePath,
  });
  for (const [index, entry] of entries.entries()) {
    const { perkId, record } = readMountPerk([index, entry], { perks, skillPerkIds, sourcePath });
    const cost = expectNumber(record.essence, {
      entityId: `mount.perks.${perkId}`,
      fieldPath: "essence",
      sourcePath,
    });
    perks[perkId] = { sources: [{ cost, mountAppearanceId, type: "horse_statue" }] };

    localizeMountPerk(perkId, { fiddle, localizer, perksData }, perkLocaleNames);
  }
  return perks;
};

interface MountPerkContext {
  mountAppearanceId: MountAppearanceId;
  skillPerkIds: ReadonlySet<string>;
}

/**
 * The Mistmare's perks are the Horse Statue's menu, `ui/skill_menu/mount.toml`: one tier of perks,
 * each bought with essence once the player has the mount. Names come from `perks/<id>/name`, like
 * every skill perk. Throws on a tier beyond the first, which the tracker would need a review to
 * model, & on a perk listed twice or sharing its ID with a skill perk, since both share
 * `unlockedPerks` & the perks locale chunk.
 */
const extractMountPerks = (
  fiddle: ParsedGameData,
  localizer: Localizer,
  { mountAppearanceId, skillPerkIds }: MountPerkContext,
): { perks: Mount["perks"] } & Pick<MountExtraction, "perkLocaleNames"> => {
  const perkLocaleNames = recordFromKeys<LocaleCode, Record<PerkId, string>>(
    LOCALE_CODES,
    () => ({}),
  );
  const { menu, sourcePath } = requireMountPerkMenu(fiddle);

  const perks = collectMountPerks(
    { menu, sourcePath },
    { fiddle, localizer, mountAppearanceId, skillPerkIds },
    perkLocaleNames,
  );
  return { perkLocaleNames, perks };
};

/**
 * The quest whose start repairs the Horse Statue. The statue's requirement is a cutscene, which
 * the cutscene-quest map resolves to the quest it leads into, so the source can name a quest.
 */
const horseStatueQuest = (context: RequirementContext): QuestId => {
  const location = {
    fieldPath: HORSE_STATUE_REQUIREMENT,
    sourcePath: "fiddle/requirements.toml",
  };
  const expression = parseRequirements({ [HORSE_STATUE_REQUIREMENT]: true }, context, location);
  const availability = projectRequirementExpressionToAvailability(expression, context, location);
  if (availability.type !== "quest" || availability.state !== "available") {
    throw new Error(
      `Expected "${HORSE_STATUE_REQUIREMENT}" to resolve to a quest becoming available, got ${JSON.stringify(availability)}`,
    );
  }
  return availability.questId;
};

export { extractMount };
export type { MountExtraction };
