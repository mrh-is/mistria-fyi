import type { SourceChecklistRow } from "#lib/controllers/source-checklist/checklist-row.js";
import { trackerData } from "#lib/data/index.js";
import { animalNameId, getName, nameCollator } from "#lib/data/names.js";
import { isDoableToday } from "#lib/engine/availability.js";
import type { ProgressContext } from "#lib/engine/progress.js";
import { recipePlacements } from "#lib/engine/projections/recipes.js";
import { isConditionVisible } from "#lib/engine/visibility/conditions.js";
import { inLocale } from "#lib/i18n/locale-runtime.js";
import { ledgerPlacement } from "#lib/presentation/ledger.js";
import type { LedgerPlacement } from "#lib/presentation/ledger.js";
import type { LocaleCode } from "#lib/types/locale.js";
import type { CosmeticSlot, ItemId, QuestType } from "#lib/types/tracker-data.js";
import type { VisibilityCondition } from "#lib/types/visibility.js";
import { recordEntries } from "#lib/utils/record.js";

type LedgerCategory = "animals" | "cosmetics" | "museum" | "quests" | "recipes";

type CategoryRow = LedgerPlacement & SourceChecklistRow;

interface CategorySection {
  readonly id: string;
  readonly name: string;
  readonly progress: { readonly completed: number; readonly total: number };
  readonly rows: readonly CategoryRow[];
  readonly spoilered?: boolean;
  readonly subsections?: readonly CategorySection[];
}

interface SectionHeading {
  readonly gate?: VisibilityCondition;
  readonly id: string;
  readonly name: string;
}

interface Named {
  readonly name: string;
}

/** What a category's sections are built from & with. */
interface SectionBuilder {
  readonly byId: ReadonlyMap<string, CategoryRow>;
  readonly compare: (left: Named, right: Named) => number;
  readonly group: (heading: SectionHeading, rows: readonly CategoryRow[]) => CategorySection;
  readonly locale: LocaleCode;
  /** A section whose rows are those of its subsections. */
  readonly parent: (
    heading: SectionHeading,
    subsections: readonly CategorySection[],
  ) => CategorySection;
  readonly rows: readonly CategoryRow[];
}

const slotLabels: Partial<Record<CosmeticSlot, () => string>> = {
  back: () => "Back",
  bottom: () => "Bottoms",
  face_gear: () => "Face gear",
  feet: () => "Shoes",
  hair: () => "Hair",
  head_gear: () => "Head gear",
  top: () => "Tops",
};

const animalLabels = {
  appearances: () => "Appearances",
  colors: () => "Colors",
  cosmetics: () => "Cosmetics",
  perks: () => "Perks",
  petCosmetics: () => "Pet cosmetics",
  petSkins: () => "Pet skins",
};

const questLabel = (type: QuestType, locale: LocaleCode): string => {
  switch (type) {
    case "cooking": {
      return getName("ui", "cooking_challenges", locale);
    }
    case "crown": {
      return getName("ui", "crown_requests", locale);
    }
    case "fetch": {
      return "Fetch quests";
    }
    case "heart": {
      return getName("ui", "heart_quests", locale);
    }
    case "mission": {
      return getName("ui", "mission_quests", locale);
    }
    case "story": {
      return getName("ui", "story_quests", locale);
    }
  }
};

/**
 * The section handles species and quest-type gates. A revealed section still covers entries with
 * their own unmet gates and the check-off still uses the original visibility condition.
 */
const ownGate = (entry: SourceChecklistRow): undefined | VisibilityCondition => {
  if (entry.category === "quests") {
    return entry.questVisibility;
  }
  return entry.reportCategory === "animal-variants" || entry.reportCategory === "animal-cosmetics"
    ? undefined
    : entry.visibility;
};

const toCategoryRow = (entry: SourceChecklistRow, ctx: ProgressContext): CategoryRow => ({
  ...entry,
  ...ledgerPlacement(entry.sources, ctx, {
    completed: entry.completed,
    doable: entry.obtainable && entry.locked !== true && isDoableToday(entry, ctx),
    spoilered:
      entry.spoilered === true || !isConditionVisible(ownGate(entry), ctx.progressionState),
  }),
});

const createSectionBuilder = (
  rows: readonly CategoryRow[],
  ctx: ProgressContext,
  locale: LocaleCode,
): SectionBuilder => {
  const collator = nameCollator(locale);
  const compare = (left: Named, right: Named): number => collator.compare(left.name, right.name);

  const group = (
    { gate, id, name }: SectionHeading,
    members: readonly CategoryRow[],
  ): CategorySection => {
    const obtainable = members.filter((row) => row.obtainable);
    return {
      id,
      name,
      progress: {
        completed: obtainable.filter((row) => row.completed).length,
        total: obtainable.length,
      },
      rows: members,
      spoilered: !isConditionVisible(gate, ctx.progressionState),
    };
  };

  return {
    byId: new Map(rows.map((row) => [row.id, row])),
    compare,
    group,
    locale,
    parent: (heading, subsections) => ({
      ...group(
        heading,
        subsections.flatMap((section) => section.rows),
      ),
      subsections: subsections.filter((section) => section.rows.length > 0).toSorted(compare),
    }),
    rows,
  };
};

const museumSections = ({
  byId,
  compare,
  group,
  locale,
  parent,
}: SectionBuilder): CategorySection[] =>
  recordEntries(trackerData.museum).map(([id, wing]) =>
    parent(
      { id, name: getName("museum_wings", id, locale) },
      recordEntries(wing.sets).map(([setId, set]) =>
        group(
          { id: `${id}-${setId}`, name: getName("museum_wings", `${id}/sets/${setId}`, locale) },
          set.items.flatMap((item) => byId.get(item) ?? []).toSorted(compare),
        ),
      ),
    ),
  );

const farmAnimalSections = ({
  compare,
  group,
  locale,
  parent,
  rows,
}: SectionBuilder): CategorySection[] =>
  recordEntries(trackerData.animals).map(([id, animal]) => {
    const members = rows.filter((row) => row.id.startsWith(`${id}/`));
    return parent(
      {
        gate: animal.visibility,
        id,
        name: getName("animals", animalNameId(id, "core"), locale),
      },
      [
        group(
          { id: `${id}-colors`, name: animalLabels.colors() },
          members.filter((row) => row.reportCategory === "animal-variants"),
        ),
        group(
          { id: `${id}-cosmetics`, name: animalLabels.cosmetics() },
          members.filter((row) => row.reportCategory === "animal-cosmetics").toSorted(compare),
        ),
      ],
    );
  });

const animalSections = (builder: SectionBuilder): CategorySection[] => {
  const { compare, group, locale, parent, rows } = builder;
  return [
    ...farmAnimalSections(builder),
    parent({ id: "mount", name: getName("ui", "mount", locale) }, [
      group(
        { id: "mount-appearances", name: animalLabels.appearances() },
        rows.filter((row) => row.reportCategory === "mount-appearance").toSorted(compare),
      ),
      group(
        { id: "mount-perks", name: animalLabels.perks() },
        rows.filter((row) => row.reportCategory === "mount-perk").toSorted(compare),
      ),
    ]),
    group(
      { id: "pet-cosmetics", name: animalLabels.petCosmetics() },
      rows.filter((row) => row.reportCategory === "pet-cosmetic"),
    ),
    group(
      { id: "pet-skins", name: animalLabels.petSkins() },
      rows.filter((row) => row.reportCategory === "pet-skin"),
    ),
  ];
};

const cosmeticSections = ({
  byId,
  compare,
  group,
  locale,
  parent,
}: SectionBuilder): CategorySection[] =>
  recordEntries(trackerData.cosmeticSlots).map(([id, { subCategories }]) => {
    const slotItems = recordEntries(trackerData.cosmetics).filter(([, item]) => item.slot === id);
    const subsections = subCategories.map((sub) =>
      group(
        { id: `${id}-${sub}`, name: getName("cosmetics/subcategories", sub, locale) },
        slotItems
          .filter(([, item]) => item.subCategory === sub)
          .flatMap(([key]) => byId.get(key) ?? [])
          .toSorted(compare),
      ),
    );
    if (subsections.length === 1) {
      const [{ name, rows }] = subsections;
      return group({ id, name }, rows);
    }
    const label = slotLabels[id];
    if (!label) {
      throw new Error(`Missing heading for cosmetic slot ${id}`);
    }
    return parent({ id, name: label() }, subsections);
  });

/** A recipe goes by the item it makes. */
const namedForItem = (recipe: CategoryRow, itemId: ItemId, locale: LocaleCode): CategoryRow => ({
  ...recipe,
  name: getName("items", itemId, locale),
  sprite: itemId,
});

const recipeSections = ({ byId, compare, group, locale }: SectionBuilder): CategorySection[] =>
  recipePlacements().map(({ categoryId, recipes }) =>
    group(
      { id: categoryId, name: getName("ui", categoryId, locale) },
      recipes
        .flatMap(({ itemId, recipeId }) => {
          const recipe = byId.get(recipeId);
          return recipe ? [namedForItem(recipe, itemId, locale)] : [];
        })
        .toSorted(compare),
    ),
  );

const questSections = ({ group, locale, rows }: SectionBuilder): CategorySection[] =>
  recordEntries(trackerData.quests).map(([type]) =>
    group(
      { gate: trackerData.categoryVisibility[type], id: type, name: questLabel(type, locale) },
      rows.filter((row) => row.questType === type),
    ),
  );

const SECTIONS: Record<LedgerCategory, (builder: SectionBuilder) => CategorySection[]> = {
  animals: animalSections,
  cosmetics: cosmeticSections,
  museum: museumSections,
  quests: questSections,
  recipes: recipeSections,
};

const categorySections = (
  category: LedgerCategory,
  entries: readonly SourceChecklistRow[],
  { ctx, locale }: { readonly ctx: ProgressContext; readonly locale: LocaleCode },
): CategorySection[] => {
  const rows = entries.map((entry) => toCategoryRow(entry, ctx));
  const builder = createSectionBuilder(rows, ctx, locale);
  return inLocale(locale, () => SECTIONS[category](builder))
    .filter((section) => section.rows.length > 0)
    .toSorted(builder.compare);
};

export { categorySections };
export type { CategorySection, LedgerCategory };
