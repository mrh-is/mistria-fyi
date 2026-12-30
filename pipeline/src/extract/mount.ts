import type { Source } from "#lib/types/acquisition.js";
import { LOCALE_CODES } from "#lib/types/locale.js";
import type { LocaleCode } from "#lib/types/locale.js";
import type { Mount, MountAppearanceId, QuestId } from "#lib/types/tracker-data.js";
import type { Mutable, Stateful } from "#lib/utils/mutable.js";
import { recordFromKeys } from "#lib/utils/record.js";

import { projectRequirementExpressionToAvailability } from "../acquisition/requirement-projector.js";
import { expectNonEmptyString, tableAt, tableEntries } from "../data-shapes.js";
import { toMountAppearanceId } from "../ids.js";
import type { Localizer } from "../localize/localize.js";
import type { MountAppearanceUnlock } from "../overrides/game-facts.js";
import { HORSE_STATUE_ESSENCE_COST, MOUNT_APPEARANCE_UNLOCKS } from "../overrides/game-facts.js";
import type { ParsedGameData } from "../parse/parse-fiddle.js";
import { sourceFileFor } from "../parse/parse-fiddle.js";
import type { RequirementContext } from "../parse/requirements.js";
import { parseRequirements } from "../parse/requirements.js";
import type { MountPerkExtraction } from "./mount-perks.js";
import { extractMountPerks } from "./mount-perks.js";

interface MountExtraction extends Pick<MountPerkExtraction, "perkLocaleNames"> {
  readonly localeNames: Readonly<Record<LocaleCode, Readonly<Record<MountAppearanceId, string>>>>;
  readonly mount: Mount;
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
  }: Readonly<{
    appearanceId: MountAppearanceId;
    fiddle: ParsedGameData;
    id: string;
    miscLocal: ReturnType<typeof tableAt>;
  }>,
  localizer: Localizer,
  localeNames: Mutable<MountExtraction["localeNames"]>,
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
  }: Readonly<{
    sourcePath: string;
    unlockSources: Readonly<Record<MountAppearanceUnlock, Source>>;
    variants: Readonly<Record<string, unknown>>;
  }>,
  {
    localizer,
    miscLocal,
    fiddle,
  }: Readonly<{
    fiddle: ParsedGameData;
    localizer: Localizer;
    miscLocal: ReturnType<typeof tableAt>;
  }>,
  {
    appearances,
    localeNames,
  }: Readonly<{
    appearances: Stateful<Mount["appearances"]>;
    localeNames: Mutable<MountExtraction["localeNames"]>;
  }>,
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
  }: Readonly<{ fiddle: ParsedGameData; requirementContext: RequirementContext }>,
  localizer: Localizer,
  localeNames: Mutable<MountExtraction["localeNames"]>,
): Mount["appearances"] => {
  const variants = requireHorseVariants(fiddle);

  const miscLocal = tableAt(fiddle, "misc_local");
  const sourcePath = sourceFileFor(fiddle, "ranching.animals.horse");
  const unlockSources = mountAppearanceUnlockSources(requirementContext);

  const appearances: Stateful<Mount["appearances"]> = {};
  collectMountAppearances(
    { sourcePath, unlockSources, variants },
    { fiddle, localizer, miscLocal },
    { appearances, localeNames },
  );
  return appearances;
};

interface MountRequirements {
  readonly requirementContext: RequirementContext;
  readonly skillPerkIds: ReadonlySet<string>;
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
