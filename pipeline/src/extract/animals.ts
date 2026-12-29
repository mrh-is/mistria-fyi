import type { Source } from "#lib/types/acquisition.js";
import { LOCALE_CODES } from "#lib/types/locale.js";
import type { LocaleCode } from "#lib/types/locale.js";
import type {
  Animal,
  AnimalCosmetic,
  AnimalId,
  AnimalVariant,
  AnimalVariantId,
  AnimalVariantTier,
  CosmeticId,
} from "#lib/types/tracker-data.js";
import { hasText } from "#lib/utils/has-text.js";
import type { Mutable } from "#lib/utils/mutable.js";
import { recordFromKeys } from "#lib/utils/record.js";

import type { SourceDraft } from "../acquisition/required-sources.js";
import {
  expectNonEmptyString,
  expectRecord,
  optionalBoolean,
  optionalNumber,
  optionalString,
  tableAt,
  tableEntries,
} from "../data-shapes.js";
import { toAnimalId, toAnimalVariantId, toCosmeticId } from "../ids.js";
import type { Localizer } from "../localize/localize.js";
import { sourceFileFor } from "../parse/parse-fiddle.js";
import type { ParsedGameData } from "../parse/parse-fiddle.js";

/** An `Animal` whose cosmetics' sources assembly has yet to attach & check. */
type AnimalDraft = {
  readonly cosmetics: Readonly<Record<CosmeticId, SourceDraft<AnimalCosmetic>>>;
} & Omit<Animal, "cosmetics">;

interface AnimalExtraction {
  readonly animals: Readonly<Record<AnimalId, AnimalDraft>>;
  readonly localeNames: Readonly<Record<LocaleCode, Readonly<Record<string, string>>>>;
}

const readAcquirableVariants = (
  rawVariants: Readonly<Record<string, unknown>>,
  id: string,
  sourcePath: string,
) => {
  const variants = Object.entries(rawVariants);
  const acquirableVariants = variants
    .filter(([vid]) => vid !== "default")
    .map(([vid, rawVariant]) => ({
      variant: expectRecord(rawVariant, {
        entityId: id,
        fieldPath: `variants.${vid}`,
        sourcePath,
      }),
      vid,
    }))
    .filter(({ variant }) => variant.acquirable !== false);
  return { acquirableVariants, omitted: variants.length - acquirableVariants.length };
};

const addAnimalVariant = (
  {
    id,
    sourcePath,
    variant,
    vid,
  }: Readonly<{
    id: string;
    sourcePath: string;
    variant: Readonly<Record<string, unknown>>;
    vid: string;
  }>,
  tierBuckets: Mutable<Map<number, Record<AnimalVariantId, AnimalVariant>>>,
  {
    localeNames,
    localizer,
  }: Readonly<{ localeNames: AnimalExtraction["localeNames"]; localizer: Localizer }>,
): void => {
  const isDefaultUnlocked = optionalBoolean(variant, "default_unlocked") ?? false;
  const tier = isDefaultUnlocked ? 1 : (optionalNumber(variant, "tier") ?? 1);
  const source: Extract<Source, { type: "breed" | "default" }> = isDefaultUnlocked
    ? { type: "default" }
    : { type: "breed" };

  const bucket = tierBuckets.get(tier) ?? {};
  if (!tierBuckets.has(tier)) {
    tierBuckets.set(tier, bucket);
  }
  const name = expectNonEmptyString(variant.name, {
    entityId: `ranching.animals.${id}.variants.${vid}`,
    fieldPath: "name",
    sourcePath,
  });
  bucket[toAnimalVariantId(vid)] = { source };
  localizeAnimalName(
    id,
    { englishValue: name, id: vid, section: "variants" },
    { localeNames, localizer },
  );
};

const extractVariantTiers = (
  {
    id,
    sourcePath,
    rawVariants,
  }: Readonly<{ id: string; rawVariants: ReturnType<typeof tableAt>; sourcePath: string }>,
  {
    localeNames,
    localizer,
  }: Readonly<{ localeNames: AnimalExtraction["localeNames"]; localizer: Localizer }>,
) => {
  let skippedVariants = 0;
  const tierBuckets = new Map<number, Record<AnimalVariantId, AnimalVariant>>();
  if (rawVariants) {
    const { acquirableVariants, omitted } = readAcquirableVariants(rawVariants, id, sourcePath);
    skippedVariants += omitted;
    for (const { variant, vid } of acquirableVariants) {
      addAnimalVariant({ id, sourcePath, variant, vid }, tierBuckets, { localeNames, localizer });
    }
  }

  const sortedTiers = [...tierBuckets.entries()].toSorted(([left], [right]) => left - right);
  const variantTiers: AnimalVariantTier[] = sortedTiers.map(([, bucket]) => bucket);
  return { skipped: skippedVariants, variantTiers };
};

const readBreedCosmetics = (rawVariants: ReturnType<typeof tableAt>): Set<string> => {
  const breedCosmetics = new Set<string>();
  if (rawVariants) {
    for (const [, variant] of tableEntries(rawVariants)) {
      const defaultCosmetic = optionalString(variant, "default_cosmetic");
      if (hasText(defaultCosmetic)) {
        breedCosmetics.add(defaultCosmetic);
      }
    }
  }
  return breedCosmetics;
};

const extractAnimalCosmetics = (
  {
    id,
    sourcePath,
    speciesName,
  }: Readonly<{ id: string; sourcePath: string; speciesName: string }>,
  {
    rawCosmetics,
    breedCosmetics,
  }: Readonly<{ breedCosmetics: ReadonlySet<string>; rawCosmetics: ReturnType<typeof tableAt> }>,
  {
    localeNames,
    localizer,
  }: Readonly<{ localeNames: AnimalExtraction["localeNames"]; localizer: Localizer }>,
) => {
  const cosmetics: Record<CosmeticId, SourceDraft<AnimalCosmetic>> = {};
  if (rawCosmetics) {
    for (const [cid, cosmetic] of tableEntries(rawCosmetics)) {
      const rawName = expectNonEmptyString(cosmetic.name, {
        entityId: `ranching.animals.${id}.cosmetics.${cid}`,
        fieldPath: "name",
        sourcePath,
      });
      const stripped = rawName.replace(new RegExp(`\\b${speciesName}\\b\\s*`, "iu"), "").trim();
      const sources: Source[] = breedCosmetics.has(cid) ? [{ type: "breed" }] : [];
      cosmetics[toCosmeticId(cid)] = { sources };
      localizeAnimalName(
        id,
        { englishValue: stripped || rawName, id: cid, section: "cosmetics" },
        { localeNames, localizer },
      );
    }
  }
  return cosmetics;
};

const readAnimalSpeciesTables = (
  fiddle: ParsedGameData,
  id: string,
  animal: Readonly<Record<string, unknown>>,
) => {
  const sourcePath = sourceFileFor(fiddle, `ranching.animals.${id}`);

  const core = tableAt(animal, "core");
  const rawVariants = tableAt(animal, "variants");
  const rawCosmetics = tableAt(animal, "cosmetics");
  return { core, rawCosmetics, rawVariants, sourcePath };
};

const extractAnimalSpecies = (
  [id, animal]: readonly [string, Readonly<Record<string, unknown>>],
  fiddle: ParsedGameData,
  {
    localeNames,
    localizer,
  }: Readonly<{ localeNames: AnimalExtraction["localeNames"]; localizer: Localizer }>,
) => {
  const { core, rawCosmetics, rawVariants, sourcePath } = readAnimalSpeciesTables(
    fiddle,
    id,
    animal,
  );

  const { variantTiers, skipped } = extractVariantTiers(
    { id, rawVariants, sourcePath },
    { localeNames, localizer },
  );

  const speciesName = expectNonEmptyString(core?.name, {
    entityId: `ranching.animals.${id}.core`,
    fieldPath: "name",
    sourcePath,
  });
  localizeAnimalName(
    id,
    { englishValue: speciesName, id: undefined, section: "core" },
    { localeNames, localizer },
  );
  const breedCosmetics = readBreedCosmetics(rawVariants);

  const cosmetics = extractAnimalCosmetics(
    { id, sourcePath, speciesName },
    { breedCosmetics, rawCosmetics },
    { localeNames, localizer },
  );

  return { draft: { cosmetics, variantTiers }, skipped };
};

const logAnimalCounts = (result: AnimalExtraction["animals"], skippedVariants: number): void => {
  const totalVariants = Object.values(result).reduce(
    (total, animal) =>
      total + animal.variantTiers.reduce((count, tier) => count + Object.keys(tier).length, 0),
    0,
  );
  console.log(
    `  Animals: ${Object.keys(result).length} types, ` +
      `${totalVariants} variants ` +
      `(${skippedVariants} template/unacquirable variants skipped), ` +
      `${Object.values(result).reduce((total, animal) => total + Object.keys(animal.cosmetics).length, 0)} cosmetics`,
  );
};

const collectAnimalSpecies = (
  animals: Readonly<Record<string, unknown>>,
  fiddle: ParsedGameData,
  {
    localeNames,
    localizer,
  }: Readonly<{ localeNames: AnimalExtraction["localeNames"]; localizer: Localizer }>,
) => {
  const result: Record<AnimalId, AnimalDraft> = {};
  let skippedVariants = 0;

  for (const [id, animal] of tableEntries(animals)) {
    const { draft, skipped } = extractAnimalSpecies([id, animal], fiddle, {
      localeNames,
      localizer,
    });
    result[toAnimalId(id)] = draft;
    skippedVariants += skipped;
  }
  return { result, skippedVariants };
};

/**
 * Normalizes ranching.animals into tracker species, omitting template and non-acquirable variants.
 * Variants are grouped into tiers; default-unlocked variants always land in tier 1.
 */
const extractAnimals = (fiddle: ParsedGameData, localizer: Localizer): AnimalExtraction => {
  const localeNames = recordFromKeys<LocaleCode, Record<string, string>>(LOCALE_CODES, () => ({}));
  const ranching = tableAt(fiddle, "ranching");
  const animals = tableAt(ranching, "animals");
  if (!animals) {
    return { animals: {}, localeNames };
  }

  const { result, skippedVariants } = collectAnimalSpecies(animals, fiddle, {
    localeNames,
    localizer,
  });
  logAnimalCounts(result, skippedVariants);
  return { animals: result, localeNames };
};

interface AnimalNameField {
  readonly englishValue: string;
  readonly id: string | undefined;
  readonly section: "core" | "cosmetics" | "variants";
}

interface AnimalNameLocalization {
  readonly localeNames: Mutable<Record<LocaleCode, Record<string, string>>>;
  readonly localizer: Localizer;
}

const localizeAnimalName = (
  animalId: string,
  { section, id, englishValue }: AnimalNameField,
  { localeNames, localizer }: AnimalNameLocalization,
): void => {
  const { values } = localizer.localizeField({
    category: `ranching/animals/${animalId}`,
    classification: "localizable",
    englishValue,
    field: "name",
    id: hasText(id) ? `${section}/${id}` : section,
  });
  const key = hasText(id) ? `${animalId}/${section}/${id}` : `${animalId}/${section}`;
  for (const locale of LOCALE_CODES) {
    localeNames[locale][key] = values[locale];
  }
};

export { extractAnimals };
export type { AnimalDraft, AnimalExtraction };
