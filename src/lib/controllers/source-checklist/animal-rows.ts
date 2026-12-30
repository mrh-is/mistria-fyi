import { trackerData } from "#lib/data/index.js";
import { animalNameId, getName } from "#lib/data/names.js";
import { isAnimalVariantSpoilered } from "#lib/engine/animal-availability.js";
import type { ProgressContext } from "#lib/engine/progress.js";
import { projectAnimals } from "#lib/engine/projections/animals.js";
import { userState } from "#lib/stores/user-state.svelte.js";

import type { SourceChecklistDraft } from "./checklist-row.js";
import { checklistRow } from "./checklist-row.js";

type AnimalRow = ReturnType<typeof projectAnimals>["rows"][number];

type AnimalRowOf<Kind extends AnimalRow["kind"]> = Extract<AnimalRow, { kind: Kind }>;

const animalVariantRow = (
  { animalId, completed, variantId }: AnimalRowOf<"variant">,
  ctx: ProgressContext,
  showSpoilers: boolean,
): SourceChecklistDraft => {
  const { variantTiers, visibility } = trackerData.animals[animalId];
  const tier = variantTiers.findIndex((variants) => variantId in variants);
  const isSpoilered = (shown: boolean): boolean =>
    isAnimalVariantSpoilered(animalId, variantId, {
      completedVariants: ctx.progress.animals[animalId],
      showSpoilers: shown,
    });
  return checklistRow({
    category: "animals",
    completed,
    describe: (locale) => {
      const species = getName("animals", animalNameId(animalId, "core"), locale);
      const tierName =
        variantTiers.length > 1 ? getName("ui", `tier_${tier + 1}`, locale) : undefined;
      return {
        name: getName("animals", animalNameId(animalId, "variants", variantId), locale),
        searchNames: [species],
        subtitle: [species, tierName].filter(Boolean).join(" · "),
      };
    },
    entity: { sources: [variantTiers[tier][variantId].source], visibility },
    extra: {
      locked: isSpoilered(false),
      spoilered: isSpoilered(showSpoilers),
    },
    id: `${animalId}/${variantId}`,
    reportCategory: "animal-variants",
    toggle: () => {
      userState.toggleAnimalVariant(animalId, variantId);
    },
  });
};

const animalCosmeticRow = ({
  animalId,
  completed,
  cosmeticId,
}: AnimalRowOf<"cosmetic">): SourceChecklistDraft => {
  const { cosmetics, visibility } = trackerData.animals[animalId];
  return checklistRow({
    category: "animals",
    completed,
    describe: (locale) => {
      const species = getName("animals", animalNameId(animalId, "core"), locale);
      return {
        name: getName("animals", animalNameId(animalId, "cosmetics", cosmeticId), locale),
        searchNames: [species],
        subtitle: species,
      };
    },
    entity: { ...cosmetics[cosmeticId], visibility },
    id: `${animalId}/${cosmeticId}`,
    reportCategory: "animal-cosmetics",
    toggle: () => {
      userState.toggleAnimalCosmetic(animalId, cosmeticId);
    },
  });
};

const mountRow = (row: AnimalRowOf<"mountAppearance" | "mountPerk">): SourceChecklistDraft =>
  row.kind === "mountAppearance"
    ? checklistRow({
        category: "animals",
        completed: row.completed,
        describe: (locale) => ({ name: getName("mount", row.id, locale) }),
        entity: trackerData.mount.appearances[row.id],
        id: row.id,
        reportCategory: "mount-appearance",
        toggle: () => {
          userState.toggleMountAppearance(row.id);
        },
      })
    : checklistRow({
        category: "animals",
        completed: row.completed,
        describe: (locale) => ({ name: getName("perks", row.id, locale) }),
        entity: trackerData.mount.perks[row.id],
        id: row.id,
        reportCategory: "mount-perk",
        toggle: () => {
          userState.togglePerk(row.id);
        },
      });

const petRow = (row: AnimalRowOf<"petCosmetic" | "petSkin">): SourceChecklistDraft =>
  row.kind === "petCosmetic"
    ? checklistRow({
        category: "animals",
        completed: row.completed,
        describe: (locale) => ({ name: getName("pets/cosmetic_sets", row.id, locale) }),
        entity: trackerData.pets.cosmetics[row.id],
        id: row.id,
        reportCategory: "pet-cosmetic",
        toggle: () => {
          userState.togglePetCosmetic(row.id);
        },
      })
    : checklistRow({
        category: "animals",
        completed: row.completed,
        describe: (locale) => ({ name: getName("pets/skins", row.id, locale) }),
        entity: trackerData.pets.skins[row.id],
        id: row.id,
        reportCategory: "pet-skin",
        toggle: () => {
          userState.togglePetSkin(row.id);
        },
      });

const animalRow = (
  row: AnimalRow,
  ctx: ProgressContext,
  showSpoilers: boolean,
): SourceChecklistDraft => {
  switch (row.kind) {
    case "variant": {
      return animalVariantRow(row, ctx, showSpoilers);
    }
    case "cosmetic": {
      return animalCosmeticRow(row);
    }
    case "mountAppearance":
    case "mountPerk": {
      return mountRow(row);
    }
    case "petCosmetic":
    case "petSkin": {
      return petRow(row);
    }
  }
};

const animalRows = (ctx: ProgressContext, showSpoilers: boolean): SourceChecklistDraft[] =>
  projectAnimals(ctx).rows.map((row) => animalRow(row, ctx, showSpoilers));

export { animalRows };
