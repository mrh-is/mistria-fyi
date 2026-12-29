import { LOCALE_CODES } from "#lib/types/locale.js";
import type { LocaleCode } from "#lib/types/locale.js";
import type {
  PetCosmeticSet,
  PetCosmeticSetId,
  PetSkin,
  PetSkinId,
} from "#lib/types/tracker-data.js";
import { hasText } from "#lib/utils/has-text.js";
import type { Mutable, Stateful } from "#lib/utils/mutable.js";
import { recordFromKeys } from "#lib/utils/record.js";

import type { SourceDraft } from "../acquisition/required-sources.js";
import { optionalString, tableAt, tableEntries } from "../data-shapes.js";
import { forEachItem, titleCase } from "../extractor-helpers.js";
import { toPetCosmeticSetId, toPetSkinId } from "../ids.js";
import type { Localizer } from "../localize/localize.js";
import type { ParsedGameData } from "../parse/parse-fiddle.js";

const addPetCosmeticSet = (
  [id, set]: ReturnType<typeof tableEntries>[number],
  localizer: Localizer,
  {
    result,
    localeNames,
  }: Readonly<{
    localeNames: Mutable<Record<LocaleCode, Record<PetCosmeticSetId, string>>>;
    result: Stateful<Record<PetCosmeticSetId, SourceDraft<PetCosmeticSet>>>;
  }>,
): void => {
  const name = optionalString(set, "name") ?? titleCase(id);
  result[toPetCosmeticSetId(id)] = { sources: [] };
  const { values } = localizer.localizeField({
    category: "pets/cosmetic_sets",
    classification: "localizable",
    englishValue: name,
    field: "name",
    id,
  });
  for (const locale of LOCALE_CODES) {
    localeNames[locale][toPetCosmeticSetId(id)] = values[locale];
  }
};

const extractPetCosmetics = (
  fiddle: ParsedGameData,
  localizer: Localizer,
): {
  cosmetics: Record<PetCosmeticSetId, SourceDraft<PetCosmeticSet>>;
  localeNames: Record<LocaleCode, Record<PetCosmeticSetId, string>>;
} => {
  const localeNames = recordFromKeys<LocaleCode, Record<PetCosmeticSetId, string>>(
    LOCALE_CODES,
    () => ({}),
  );
  const pets = tableAt(fiddle, "pets");
  const sets = tableAt(pets, "cosmetic_sets");
  if (!sets) {
    return { cosmetics: {}, localeNames };
  }

  const result: Record<PetCosmeticSetId, SourceDraft<PetCosmeticSet>> = {};
  for (const [id, set] of tableEntries(sets)) {
    addPetCosmeticSet([id, set], localizer, { localeNames, result });
  }

  console.log(`  Pet cosmetic sets: ${Object.keys(result).length}`);
  return { cosmetics: result, localeNames };
};

/**
 * Every locale names a pet skin item “<Pet Skin>: <name>”, with its own translation of the label
 * and an ASCII or full-width colon (“Apparence d'animal : magmatou”, “ペットスキン：ナエネミー”).
 */
const PET_SKIN_ITEM_PREFIX = /^[^:：]+[:：]\s*/u;

const localizedPetSkinName = (
  { itemId, skinUnlock }: Readonly<{ itemId: string; skinUnlock: string }>,
  locale: LocaleCode,
  itemLocaleNames: Readonly<Record<LocaleCode, Readonly<Record<string, string>>>>,
): string => {
  const name = itemLocaleNames[locale][itemId];
  if (!name) {
    throw new Error(`Pet skin "${skinUnlock}" has no "${locale}" item name`);
  }
  const skinName = name.replace(PET_SKIN_ITEM_PREFIX, "");
  if (skinName === name || !skinName) {
    throw new Error(`Pet skin item "${itemId}" has no "Pet Skin:" prefix in "${locale}"`);
  }
  // The game lowercases the name after the label (“jeune pousse”); it stands alone here.
  return skinName.charAt(0).toLocaleUpperCase(locale) + skinName.slice(1);
};

const extractPetSkins = (
  fiddle: ParsedGameData,
  itemLocaleNames: Readonly<Record<LocaleCode, Readonly<Record<string, string>>>>,
): {
  localeNames: Record<LocaleCode, Record<PetSkinId, string>>;
  skins: Record<PetSkinId, SourceDraft<PetSkin>>;
} => {
  const result: Record<PetSkinId, SourceDraft<PetSkin>> = {};
  const localeNames = recordFromKeys<LocaleCode, Record<PetSkinId, string>>(
    LOCALE_CODES,
    () => ({}),
  );

  forEachItem(fiddle, (itemId, item) => {
    const skinUnlock = optionalString(item, "pet_skin_unlock");
    if (!hasText(skinUnlock)) {
      return;
    }

    const skinId = toPetSkinId(skinUnlock);
    result[skinId] = { sources: [] };
    for (const locale of LOCALE_CODES) {
      localeNames[locale][skinId] = localizedPetSkinName(
        { itemId, skinUnlock },
        locale,
        itemLocaleNames,
      );
    }
  });

  console.log(`  Pet skins: ${Object.keys(result).length}`);
  return { localeNames, skins: result };
};

export { extractPetCosmetics, extractPetSkins };
