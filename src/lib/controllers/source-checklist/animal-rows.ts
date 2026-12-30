import { trackerData } from "#lib/data/index.js";
import { animalNameId, getName } from "#lib/data/names.js";
import { isAnimalVariantSpoilered } from "#lib/engine/animal-availability.js";
import type { ProgressContext } from "#lib/engine/progress.js";
import { projectAnimals } from "#lib/engine/projections/animals.js";
import { userState } from "#lib/stores/user-state.svelte.js";
import type { LocaleCode } from "#lib/types/locale.js";

import type { SourceChecklistRow } from "./checklist-row.js";
import { checklistRow } from "./checklist-row.js";

type AnimalRow = ReturnType<typeof projectAnimals>["rows"][number];

type AnimalRowOf<Kind extends AnimalRow["kind"]> = Extract<AnimalRow, { kind: Kind }>;

interface AnimalRowDisplay {
  readonly locale: LocaleCode;
  readonly showSpoilers: boolean;
}

const animalVariantRow = (
  { animalId, completed, variantId }: AnimalRowOf<"variant">,
  ctx: ProgressContext,
  { locale, showSpoilers }: AnimalRowDisplay,
): SourceChecklistRow => {
  const { variantTiers, visibility } = trackerData.animals[animalId];
  const species = getName("animals", animalNameId(animalId, "core"), locale);
  const tier = variantTiers.findIndex((variants) => variantId in variants);
  const isSpoilered = (shown: boolean): boolean =>
    isAnimalVariantSpoilered(animalId, variantId, {
      completedVariants: ctx.progress.animals[animalId],
      showSpoilers: shown,
    });
  const tierName = variantTiers.length > 1 ? getName("ui", `tier_${tier + 1}`, locale) : undefined;
  return checklistRow({
    category: "animals",
    completed,
    entity: { sources: [variantTiers[tier][variantId].source], visibility },
    extra: {
      locked: isSpoilered(false),
      searchNames: [species],
      spoilered: isSpoilered(showSpoilers),
      subtitle: [species, tierName].filter(Boolean).join(" · "),
    },
    id: `${animalId}/${variantId}`,
    name: getName("animals", animalNameId(animalId, "variants", variantId), locale),
    reportCategory: "animal-variants",
    toggle: () => {
      userState.toggleAnimalVariant(animalId, variantId);
    },
  });
};

const animalCosmeticRow = (
  { animalId, completed, cosmeticId }: AnimalRowOf<"cosmetic">,
  locale: LocaleCode,
): SourceChecklistRow => {
  const { cosmetics, visibility } = trackerData.animals[animalId];
  const species = getName("animals", animalNameId(animalId, "core"), locale);
  return checklistRow({
    category: "animals",
    completed,
    entity: { ...cosmetics[cosmeticId], visibility },
    extra: { searchNames: [species], subtitle: species },
    id: `${animalId}/${cosmeticId}`,
    name: getName("animals", animalNameId(animalId, "cosmetics", cosmeticId), locale),
    reportCategory: "animal-cosmetics",
    toggle: () => {
      userState.toggleAnimalCosmetic(animalId, cosmeticId);
    },
  });
};

const mountRow = (
  row: AnimalRowOf<"mountAppearance" | "mountPerk">,
  locale: LocaleCode,
): SourceChecklistRow =>
  row.kind === "mountAppearance"
    ? checklistRow({
        category: "animals",
        completed: row.completed,
        entity: trackerData.mount.appearances[row.id],
        id: row.id,
        name: getName("mount", row.id, locale),
        reportCategory: "mount-appearance",
        toggle: () => {
          userState.toggleMountAppearance(row.id);
        },
      })
    : checklistRow({
        category: "animals",
        completed: row.completed,
        entity: trackerData.mount.perks[row.id],
        id: row.id,
        name: getName("perks", row.id, locale),
        reportCategory: "mount-perk",
        toggle: () => {
          userState.togglePerk(row.id);
        },
      });

const petRow = (
  row: AnimalRowOf<"petCosmetic" | "petSkin">,
  locale: LocaleCode,
): SourceChecklistRow =>
  row.kind === "petCosmetic"
    ? checklistRow({
        category: "animals",
        completed: row.completed,
        entity: trackerData.pets.cosmetics[row.id],
        id: row.id,
        name: getName("pets/cosmetic_sets", row.id, locale),
        reportCategory: "pet-cosmetic",
        toggle: () => {
          userState.togglePetCosmetic(row.id);
        },
      })
    : checklistRow({
        category: "animals",
        completed: row.completed,
        entity: trackerData.pets.skins[row.id],
        id: row.id,
        name: getName("pets/skins", row.id, locale),
        reportCategory: "pet-skin",
        toggle: () => {
          userState.togglePetSkin(row.id);
        },
      });

const animalRow = (
  row: AnimalRow,
  ctx: ProgressContext,
  { locale, showSpoilers }: AnimalRowDisplay,
): SourceChecklistRow => {
  switch (row.kind) {
    case "variant": {
      return animalVariantRow(row, ctx, { locale, showSpoilers });
    }
    case "cosmetic": {
      return animalCosmeticRow(row, locale);
    }
    case "mountAppearance":
    case "mountPerk": {
      return mountRow(row, locale);
    }
    case "petCosmetic":
    case "petSkin": {
      return petRow(row, locale);
    }
  }
};

const animalRows = (
  ctx: ProgressContext,
  locale: LocaleCode,
  showSpoilers: boolean,
): SourceChecklistRow[] =>
  projectAnimals(ctx).rows.map((row) => animalRow(row, ctx, { locale, showSpoilers }));

export { animalRows };
