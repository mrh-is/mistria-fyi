import { trackerData } from "#lib/data/index.js";
import { getAlmanacEntryVariant } from "#lib/data/item-variants.js";
import { animalNameId, getAlmanacEntryNames, getName } from "#lib/data/names.js";
import { isAnimalVariantSpoilered } from "#lib/engine/animal-availability.js";
import type { CategoryKey } from "#lib/engine/categories.js";
import type { ProgressContext } from "#lib/engine/progress.js";
import { projectAlmanac } from "#lib/engine/projections/almanac.js";
import { projectAnimals } from "#lib/engine/projections/animals.js";
import { projectMuseum } from "#lib/engine/projections/museum.js";
import { projectQuests } from "#lib/engine/projections/quests.js";
import { recipePlacements } from "#lib/engine/projections/recipes.js";
import { factKey } from "#lib/engine/provenance.js";
import type { ReportCategory } from "#lib/feedback/types.js";
import { buildQuestSections } from "#lib/presentation/quest-sections.js";
import type { QuestRow } from "#lib/presentation/quest-sections.js";
import type { SourceGroupRow } from "#lib/presentation/source-groups.js";
import { everythingRowArt } from "#lib/sprites/everything-sprites.js";
import type { RowArt } from "#lib/sprites/everything-sprites.js";
import { userState } from "#lib/stores/user-state.svelte.js";
import type { Source } from "#lib/types/acquisition.js";
import type { LocaleCode } from "#lib/types/locale.js";
import type { ItemId, QuestId, QuestType, RecipeId } from "#lib/types/tracker-data.js";
import type { ProgressState, QuestState } from "#lib/types/user-progress.js";
import type { VisibilityCondition } from "#lib/types/visibility.js";
import { hasText } from "#lib/utils/has-text.js";
import { recordEntries } from "#lib/utils/record.js";

/** The progress field each row kind records its fact under. */
const FACT_FIELDS = {
  "almanac-item": "almanac",
  "animal-cosmetics": "animalCosmetics",
  "animal-variants": "animals",
  cosmetic: "cosmetics",
  "mount-appearance": "mountAppearances",
  "mount-perk": "unlockedPerks",
  "museum-item": "museum",
  "pet-cosmetic": "petCosmetics",
  "pet-skin": "petSkins",
  quest: "questStates",
  recipe: "almanacRecipes",
  spell: "spells",
} as const satisfies Partial<Record<ReportCategory, keyof ProgressState>>;

/** One category row, with its original identity, presentation, & reversible store action. */
interface SourceChecklistRow extends SourceGroupRow {
  /** The sprite slot's art, or the designed placeholder; undefined only for an unlisted gap. */
  art?: RowArt;
  category: CategoryKey;
  /** The row's `factKey`, which picks its checkbox's mark. */
  fact: string;
  id: string;
  name: string;
  questState?: QuestState;
  reportCategory: ReportCategory;
  searchNames?: string[];
  /** Secondary words matched with the names, such as an almanac variant (“white window”). */
  searchTerms?: string[];
  subtitle?: string;
  /** Apply the category action and return its exact undo, including any recipe grants. */
  toggle: () => () => void;
}

interface RowInput {
  category: CategoryKey;
  completed: boolean;
  entity: { sources: Source[]; visibility?: VisibilityCondition };
  extra?: Partial<SourceChecklistRow>;
  id: string;
  name: string;
  reportCategory: keyof typeof FACT_FIELDS;
  toggle: () => void;
}

const checklistRow = ({ entity, extra, toggle, ...row }: RowInput): SourceChecklistRow => {
  const art = everythingRowArt(row.reportCategory, row.id);
  return {
    ...entity,
    ...(art ? { art } : {}),
    ...row,
    fact: factKey(FACT_FIELDS[row.reportCategory], row.id),
    key: `${row.category}:${row.reportCategory}:${row.id}`,
    obtainable: true,
    toggle: () => {
      toggle();
      return toggle;
    },
    ...extra,
  };
};

const almanacRows = (
  ctx: ProgressContext,
  locale: LocaleCode,
  showSpoilers: boolean,
): SourceChecklistRow[] =>
  projectAlmanac(ctx, {
    progressionState: { ...ctx.progressionState, showSpoilers },
  }).rows.map((row) => {
    const names = getAlmanacEntryNames(row.entry, locale);
    const variant = getAlmanacEntryVariant(row.entry, locale);
    return checklistRow({
      category: "almanac",
      completed: row.completed,
      entity: { sources: row.sources, visibility: row.item.visibility },
      extra: {
        obtainable: row.obtainable,
        searchNames: names,
        ...(hasText(variant) ? { searchTerms: [variant], subtitle: variant } : {}),
      },
      id: row.canonicalId,
      name: names[0],
      reportCategory: "almanac-item",
      toggle: () => {
        userState.toggleAlmanacItem(row.canonicalId);
      },
    });
  });

const museumRows = (ctx: ProgressContext, locale: LocaleCode): SourceChecklistRow[] =>
  projectMuseum(ctx).rows.map((row) =>
    checklistRow({
      category: "museum",
      completed: row.completed,
      entity: trackerData.items[row.id],
      extra: { obtainable: row.obtainable },
      id: row.id,
      name: getName("items", row.id, locale),
      reportCategory: "museum-item",
      toggle: () => {
        userState.toggleMuseumItem(row.id);
      },
    }),
  );

/** The item each recipe makes, by its first placement. */
const recipeItems = (): Map<RecipeId, ItemId> =>
  new Map(
    [...recipePlacements()]
      .flatMap(({ recipes }) => recipes)
      .toReversed()
      .map(({ itemId, recipeId }) => [recipeId, itemId]),
  );

const recipeRows = (ctx: ProgressContext, locale: LocaleCode): SourceChecklistRow[] => {
  const itemIds = recipeItems();
  return recordEntries(trackerData.recipes).map(([id, recipe]) => {
    const itemId = itemIds.get(id);
    return checklistRow({
      category: "recipes",
      completed: ctx.progress.almanacRecipes.has(id),
      entity: recipe,
      id,
      name:
        itemId === undefined ? getName("recipes", id, locale) : getName("items", itemId, locale),
      reportCategory: "recipe",
      toggle: () => {
        userState.toggleAlmanacRecipe(id);
      },
    });
  });
};

const cosmeticRows = (ctx: ProgressContext, locale: LocaleCode): SourceChecklistRow[] =>
  recordEntries(trackerData.cosmetics).map(([id, cosmetic]) =>
    checklistRow({
      category: "cosmetics",
      completed: ctx.progress.cosmetics.has(id),
      entity: cosmetic,
      id,
      name: getName("cosmetics", id, locale),
      reportCategory: "cosmetic",
      toggle: () => {
        userState.toggleCosmetic(id);
      },
    }),
  );

type AnimalRow = ReturnType<typeof projectAnimals>["rows"][number];
type AnimalRowOf<Kind extends AnimalRow["kind"]> = Extract<AnimalRow, { kind: Kind }>;

interface AnimalRowDisplay {
  locale: LocaleCode;
  showSpoilers: boolean;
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

/** What a quest needs: its own condition & its category's. */
const questVisibility = (questType: QuestType, row: QuestRow): undefined | VisibilityCondition => {
  const visibility = row.kind === "quest" ? row.visibility : undefined;
  const categoryVisibility = trackerData.categoryVisibility[questType];
  return categoryVisibility && visibility
    ? { conditions: [categoryVisibility, visibility], type: "and" }
    : (visibility ?? categoryVisibility);
};

const completeQuest = (questId: QuestId): (() => void) => {
  const completion = userState.completeQuestWithRecipes(questId);
  return () => {
    if (completion) {
      userState.undoQuestWithRecipes(questId, completion);
    }
  };
};

const questRows = (ctx: ProgressContext, locale: LocaleCode): SourceChecklistRow[] => {
  const availability = new Map(projectQuests(ctx).rows.map((row) => [row.id, row.doableAnywhere]));
  const toRow = (questType: QuestType, row: QuestRow): SourceChecklistRow[] => {
    const questId = row.kind === "craving" ? row.questId : row.id;
    if (questId === undefined) {
      return [];
    }
    const questState = ctx.progress.questStates[questId] ?? "none";
    const completed = questState === "completed";
    return [
      checklistRow({
        category: "quests",
        completed,
        entity: {
          sources: row.kind === "quest" ? row.sources : [],
          visibility: questVisibility(questType, row),
        },
        extra: {
          fact: factKey("questStates", questId),
          locked: !completed && row.kind === "quest" && availability.get(row.id) === false,
          questState,
          subtitle: row.subtitle,
          toggle: () => completeQuest(questId),
        },
        id: row.id,
        name: row.displayName,
        reportCategory: "quest",
        toggle: () => {
          completeQuest(questId);
        },
      }),
    ];
  };
  return buildQuestSections(ctx.progress, locale).flatMap(({ questType, rows }) =>
    rows.flatMap((row) => toRow(questType, row)),
  );
};

const spellRows = (ctx: ProgressContext, locale: LocaleCode): SourceChecklistRow[] =>
  recordEntries(trackerData.mines.spells).map(([id, spell]) =>
    checklistRow({
      category: "mines",
      completed: ctx.progress.spells.has(id),
      entity: spell,
      id,
      name: getName("spells", id, locale),
      reportCategory: "spell",
      toggle: () => {
        userState.toggleSpell(id);
      },
    }),
  );

const buildSourceChecklist = (
  ctx: ProgressContext,
  locale: LocaleCode,
  /** Reveals spoilered sections and rows. Availability never reads it. */
  showSpoilers = false,
): SourceChecklistRow[] => {
  const rows = [
    ...almanacRows(ctx, locale, showSpoilers),
    ...museumRows(ctx, locale),
    ...recipeRows(ctx, locale),
    ...cosmeticRows(ctx, locale),
    ...animalRows(ctx, locale, showSpoilers),
    ...questRows(ctx, locale),
    ...spellRows(ctx, locale),
  ];
  // Museum membership can repeat, but its donation is one completion fact.
  return [...new Map(rows.map((row) => [row.key, row])).values()];
};

export { buildSourceChecklist };
export type { SourceChecklistRow };
