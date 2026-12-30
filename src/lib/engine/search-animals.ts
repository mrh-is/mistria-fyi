import { animalNameId, getName } from "#lib/data/names.js";
import type { LocalizedCategoryId } from "#lib/data/names.js";
import { projectAnimals } from "#lib/engine/projections/animals.js";
import type { AnimalsRow } from "#lib/engine/projections/animals.js";
import type { SearchCandidate, SearchContext } from "#lib/engine/search.js";
import type { LocaleCode } from "#lib/types/locale.js";
import { composeDescriptorName } from "#lib/utils/format.js";

/** Animal variants, animal cosmetics (matched on the composed name), mounts, & pet collectibles. */
const searchAnimals = function* searchAnimals({
  locale,
  progressionState,
  projectionContext,
}: SearchContext): Iterable<SearchCandidate> {
  const searchableRows = projectAnimals(projectionContext, { progressionState }).rows.filter(
    (row) => !row.spoilered,
  );
  for (const row of searchableRows) {
    yield animalCandidate(row.kind, row, locale);
  }
};

type AnimalRowByKind = {
  readonly [Kind in AnimalsRow["kind"]]: Extract<AnimalsRow, { kind: Kind }>;
};

const animalCandidate = <Kind extends keyof AnimalRowByKind>(
  kind: Kind,
  row: AnimalRowByKind[Kind],
  locale: LocaleCode,
): SearchCandidate => animalCandidates[kind](row, locale);

const animalCandidates: {
  [Kind in keyof AnimalRowByKind]: (
    row: AnimalRowByKind[Kind],
    locale: LocaleCode,
  ) => SearchCandidate;
} = {
  cosmetic: (row, locale) => {
    const nameId = animalNameId(row.animalId, "cosmetics", row.cosmeticId);
    const coreId = animalNameId(row.animalId, "core");
    const name = getName("animals", nameId, locale);
    const fullName = composeDescriptorName(getName("animals", coreId, locale), name, locale);
    return {
      englishName: composeDescriptorName(
        getName("animals", coreId, "en"),
        getName("animals", nameId, "en"),
        "en",
      ),
      localizedName: fullName,
      result: () => ({
        available: true,
        category: "animals",
        completed: row.completed,
        fullName,
        id: `${row.animalId}:${row.cosmeticId}`,
        name,
      }),
    };
  },
  mountAppearance: (row, locale) =>
    collectible(
      {
        chunk: "mount",
        completed: row.completed,
        id: `mount-appearance:${row.id}`,
        nameId: row.id,
      },
      locale,
    ),
  mountPerk: (row, locale) =>
    collectible(
      { chunk: "perks", completed: row.completed, id: `mount-perk:${row.id}`, nameId: row.id },
      locale,
    ),
  petCosmetic: (row, locale) =>
    collectible(
      {
        chunk: "pets/cosmetic_sets",
        completed: row.completed,
        id: `pet-cosmetic:${row.id}`,
        nameId: row.id,
      },
      locale,
    ),
  petSkin: (row, locale) =>
    collectible(
      { chunk: "pets/skins", completed: row.completed, id: `pet-skin:${row.id}`, nameId: row.id },
      locale,
    ),
  variant: (row, locale) => {
    const nameId = animalNameId(row.animalId, "variants", row.variantId);
    const name = getName("animals", nameId, locale);
    return {
      englishName: getName("animals", nameId, "en"),
      localizedName: name,
      result: () => ({
        available: true,
        category: "animals",
        completed: row.completed,
        detail: getName("animals", animalNameId(row.animalId, "core"), locale),
        id: `${row.animalId}:${row.variantId}`,
        name,
      }),
    };
  },
};

/**
 * A pet or mount collectible (a Mistmare perk included): its name is also its full name, so ranking
 * reads it unqualified.
 */
const collectible = <Chunk extends "mount" | "perks" | "pets/cosmetic_sets" | "pets/skins">(
  {
    chunk,
    completed,
    id,
    nameId,
  }: Readonly<{ chunk: Chunk; completed: boolean; id: string; nameId: LocalizedCategoryId[Chunk] }>,
  locale: LocaleCode,
): SearchCandidate => {
  const name = getName(chunk, nameId, locale);
  return {
    englishName: getName(chunk, nameId, "en"),
    localizedName: name,
    result: () => ({ available: true, category: "animals", completed, fullName: name, id, name }),
  };
};

export { searchAnimals };
