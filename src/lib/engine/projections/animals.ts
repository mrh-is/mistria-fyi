import { trackerData } from "#lib/data/index.js";
import { isAnimalVariantSpoilered } from "#lib/engine/animal-availability.js";
import type { AvailabilityRow } from "#lib/engine/availability.js";
import type { ProgressContext } from "#lib/engine/progress.js";
import { isSpoilered } from "#lib/engine/projections/category-projection.js";
import type {
  CategoryProjection,
  CategoryProjectionOptions,
  ChecklistRow,
} from "#lib/engine/projections/category-projection.js";
import { countShelfRows, shelfFacts } from "#lib/engine/shelves.js";
import type { ShelfRow } from "#lib/engine/shelves.js";
import type {
  AnimalId,
  AnimalVariantId,
  CosmeticId,
  MountAppearanceId,
  PerkId,
  PetCosmeticSetId,
  PetSkinId,
} from "#lib/types/tracker-data.js";
import { recordEntries } from "#lib/utils/record.js";

/** One collectible on the animals page; `kind` says which progress set records it. */
type AnimalsRow = (
  | { readonly animalId: AnimalId; readonly cosmeticId: CosmeticId; readonly kind: "cosmetic" }
  | { readonly animalId: AnimalId; readonly kind: "variant"; readonly variantId: AnimalVariantId }
  | { readonly id: MountAppearanceId; readonly kind: "mountAppearance" }
  | { readonly id: PerkId; readonly kind: "mountPerk" }
  | { readonly id: PetCosmeticSetId; readonly kind: "petCosmetic" }
  | { readonly id: PetSkinId; readonly kind: "petSkin" }
) &
  ChecklistRow;

interface AnimalsProjection extends CategoryProjection {
  /** Variants, then animal cosmetics, mount appearances & perks, pet cosmetics, & pet skins. */
  readonly rows: readonly AnimalsRow[];
}

/** Every variant, cosmetic, appearance, Mistmare perk, & skin is one step. */
const projectAnimals = (
  ctx: ProgressContext,
  options: CategoryProjectionOptions = {},
): AnimalsProjection => {
  const { progress } = ctx;
  const facts = (row: AvailabilityRow, completed: boolean): ShelfRow =>
    shelfFacts(row, ctx, { completed, showsSource: options.showsSource });
  const animals = recordEntries(trackerData.animals).map(([animalId, animal]) => ({
    animal,
    animalId,
    spoilered: isSpoilered(animal.visibility, options.progressionState),
  }));
  const rows = [
    ...projectVariants(animals, progress, facts),
    ...projectAnimalCosmetics(animals, progress, facts),
    ...projectMount(progress, facts, options),
    ...projectPets(progress, facts),
  ];
  const counted =
    options.excludeSpoileredSections === true
      ? rows.filter(
          (row) =>
            !("animalId" in row) ||
            !isSpoilered(trackerData.animals[row.animalId].visibility, ctx.progressionState),
        )
      : rows;
  return { rows, totals: countShelfRows(counted) };
};

interface ProjectedAnimal {
  readonly animal: (typeof trackerData.animals)[AnimalId];
  readonly animalId: AnimalId;
  readonly spoilered: boolean;
}

type AnimalShelfFacts = (row: AvailabilityRow, completed: boolean) => ShelfRow;

const projectVariant = (
  { animal, animalId, spoilered }: ProjectedAnimal,
  {
    completedVariants,
    variant,
    variantId,
  }: Readonly<{
    completedVariants: ProgressContext["progress"]["animals"][AnimalId];
    variant: (typeof trackerData.animals)[AnimalId]["variantTiers"][number][AnimalVariantId];
    variantId: AnimalVariantId;
  }>,
  facts: AnimalShelfFacts,
): AnimalsRow => {
  const row = facts(
    { sources: [variant.source], visibility: animal.visibility },
    completedVariants?.has(variantId) ?? false,
  );
  // A tier opens only once the tier before it is found, whatever "Show spoilers" reveals.
  const locked = isAnimalVariantSpoilered(animalId, variantId, {
    completedVariants,
    showSpoilers: false,
  });
  return {
    ...row,
    animalId,
    doable: row.doable && !locked,
    doableAnywhere: row.doableAnywhere && !locked,
    kind: "variant",
    spoilered,
    variantId,
  };
};

const projectVariants = (
  animals: readonly ProjectedAnimal[],
  progress: ProgressContext["progress"],
  facts: AnimalShelfFacts,
): AnimalsRow[] => {
  const rows: AnimalsRow[] = [];
  for (const { animal, animalId, spoilered } of animals) {
    for (const tier of animal.variantTiers) {
      for (const [variantId, variant] of recordEntries(tier)) {
        rows.push(
          projectVariant(
            { animal, animalId, spoilered },
            { completedVariants: progress.animals[animalId], variant, variantId },
            facts,
          ),
        );
      }
    }
  }
  return rows;
};

const projectAnimalCosmetics = (
  animals: readonly ProjectedAnimal[],
  progress: ProgressContext["progress"],
  facts: AnimalShelfFacts,
): AnimalsRow[] => {
  const rows: AnimalsRow[] = [];
  for (const { animal, animalId, spoilered } of animals) {
    for (const [cosmeticId, cosmetic] of recordEntries(animal.cosmetics)) {
      rows.push({
        ...facts(
          { sources: cosmetic.sources, visibility: animal.visibility },
          progress.animalCosmetics[animalId]?.has(cosmeticId) ?? false,
        ),
        animalId,
        cosmeticId,
        kind: "cosmetic",
        spoilered,
      });
    }
  }
  return rows;
};

const projectMount = (
  progress: ProgressContext["progress"],
  facts: AnimalShelfFacts,
  options: CategoryProjectionOptions,
): AnimalsRow[] => {
  const rows: AnimalsRow[] = [];
  for (const [id, appearance] of recordEntries(trackerData.mount.appearances)) {
    rows.push({
      ...facts(appearance, progress.mountAppearances.has(id)),
      id,
      kind: "mountAppearance",
      spoilered: isSpoilered(appearance.visibility, options.progressionState),
    });
  }
  for (const [id, perk] of recordEntries(trackerData.mount.perks)) {
    rows.push({
      ...facts(perk, progress.unlockedPerks.has(id)),
      id,
      kind: "mountPerk",
      spoilered: isSpoilered(perk.visibility, options.progressionState),
    });
  }
  return rows;
};

const projectPets = (
  progress: ProgressContext["progress"],
  facts: AnimalShelfFacts,
): AnimalsRow[] => {
  const rows: AnimalsRow[] = [];
  for (const [id, cosmetic] of recordEntries(trackerData.pets.cosmetics)) {
    rows.push({
      ...facts({ sources: cosmetic.sources }, progress.petCosmetics.has(id)),
      id,
      kind: "petCosmetic",
      spoilered: false,
    });
  }
  for (const [id, skin] of recordEntries(trackerData.pets.skins)) {
    rows.push({
      ...facts({ sources: skin.sources }, progress.petSkins.has(id)),
      id,
      kind: "petSkin",
      spoilered: false,
    });
  }
  return rows;
};

export { projectAnimals };
export type { AnimalsProjection, AnimalsRow };
