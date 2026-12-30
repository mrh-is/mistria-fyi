import type { CategoryKey } from "#lib/engine/categories.js";
import { factKey } from "#lib/engine/provenance.js";
import type { ReportCategory } from "#lib/feedback/types.js";
import type { SourceGroupRow } from "#lib/presentation/source-groups.js";
import type { RowArt } from "#lib/sprites/everything-sprites.js";
import { everythingRowArt } from "#lib/sprites/everything-sprites.js";
import type { Source } from "#lib/types/acquisition.js";
import type { ProgressState, QuestState } from "#lib/types/user-progress.js";
import type { VisibilityCondition } from "#lib/types/visibility.js";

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
  readonly art?: RowArt;
  readonly category: CategoryKey;
  /** The row's `factKey`, which picks its checkbox's mark. */
  readonly fact: string;
  readonly id: string;
  readonly name: string;
  readonly questState?: QuestState;
  readonly reportCategory: ReportCategory;
  readonly searchNames?: readonly string[];
  /** Secondary words matched with the names, such as an almanac variant (“white window”). */
  readonly searchTerms?: readonly string[];
  readonly subtitle?: string;
  /** Apply the category action and return its exact undo, including any recipe grants. */
  readonly toggle: () => () => void;
}

interface RowInput {
  readonly category: CategoryKey;
  readonly completed: boolean;
  readonly entity: {
    readonly sources: readonly Source[];
    readonly visibility?: VisibilityCondition;
  };
  readonly extra?: Partial<SourceChecklistRow>;
  readonly id: string;
  readonly name: string;
  readonly reportCategory: keyof typeof FACT_FIELDS;
  readonly toggle: () => void;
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

export { checklistRow };
export type { SourceChecklistRow };
