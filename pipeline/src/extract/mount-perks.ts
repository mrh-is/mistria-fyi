import type { LocaleCode } from "#lib/types/locale.js";
import { LOCALE_CODES } from "#lib/types/locale.js";
import type { Mount, MountAppearanceId, PerkId } from "#lib/types/tracker-data.js";
import type { Mutable, Stateful } from "#lib/utils/mutable.js";
import { recordFromKeys } from "#lib/utils/record.js";

import {
  expectArray,
  expectNonEmptyString,
  expectNumber,
  expectRecord,
  tableAt,
} from "../data-shapes.js";
import { toPerkId } from "../ids.js";
import type { Localizer } from "../localize/localize.js";
import type { ParsedGameData } from "../parse/parse-fiddle.js";
import { sourceFileFor } from "../parse/parse-fiddle.js";

interface MountPerkExtraction {
  /** Mistmare perk names, merged into the perks locale chunk beside the skill perks. */
  readonly perkLocaleNames: Readonly<Record<LocaleCode, Readonly<Record<PerkId, string>>>>;
  readonly perks: Mount["perks"];
}

/** The mount menu's only tier: the Horse Statue sells every Mistmare perk from the start. */
const MOUNT_PERK_TIER = "tier_1";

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
  [index, entry]: readonly [number, unknown],
  {
    sourcePath,
    perks,
    skillPerkIds,
  }: Readonly<{ perks: Mount["perks"]; skillPerkIds: ReadonlySet<string>; sourcePath: string }>,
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
  }: Readonly<{
    fiddle: ParsedGameData;
    localizer: Localizer;
    perksData: ReturnType<typeof tableAt>;
  }>,
  perkLocaleNames: Mutable<MountPerkExtraction["perkLocaleNames"]>,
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
  { menu, sourcePath }: Readonly<ReturnType<typeof requireMountPerkMenu>>,
  {
    fiddle,
    localizer,
    mountAppearanceId,
    skillPerkIds,
  }: Readonly<{
    fiddle: ParsedGameData;
    localizer: Localizer;
    mountAppearanceId: MountAppearanceId;
    skillPerkIds: ReadonlySet<string>;
  }>,
  perkLocaleNames: Mutable<MountPerkExtraction["perkLocaleNames"]>,
): Mount["perks"] => {
  const perksData = tableAt(fiddle, "perks");
  const perks: Stateful<Mount["perks"]> = {};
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
  readonly mountAppearanceId: MountAppearanceId;
  readonly skillPerkIds: ReadonlySet<string>;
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
): MountPerkExtraction => {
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

export { extractMountPerks };
export type { MountPerkExtraction };
