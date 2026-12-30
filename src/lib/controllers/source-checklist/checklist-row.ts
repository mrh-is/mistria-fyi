import type { CategoryKey } from "#lib/engine/categories.js";
import { factKey } from "#lib/engine/provenance.js";
import type { ReportCategory } from "#lib/feedback/types.js";
import type { SourceGroupRow } from "#lib/presentation/source-groups.js";
import type { RowArt } from "#lib/sprites/everything-sprites.js";
import { everythingRowArt } from "#lib/sprites/everything-sprites.js";
import type { Source } from "#lib/types/acquisition.js";
import type { LocaleCode } from "#lib/types/locale.js";
import type { QuestType } from "#lib/types/tracker-data.js";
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
  /** Can't be toggled at all, such as the craving quest before a pregnancy. */
  readonly disabled?: boolean;
  /** The row's `factKey`, which picks its checkbox's mark. */
  readonly fact: string;
  readonly id: string;
  readonly name: string;
  readonly questState?: QuestState;
  readonly questType?: QuestType;
  /** The quest’s own gate, without the gate on its section. */
  readonly questVisibility?: VisibilityCondition;
  readonly reportCategory: ReportCategory;
  readonly searchNames?: readonly string[];
  /** Secondary words matched with the names, such as an almanac variant (“white window”). */
  readonly searchTerms?: readonly string[];
  /** The item whose sprite pictures the row in a ledger. */
  readonly sprite?: string;
  readonly subtitle?: string;
  /** Apply the category action and return its exact undo, including any recipe grants. */
  readonly toggle: () => () => void;
}

type RowDescription = Pick<SourceChecklistRow, "name" | "searchNames" | "searchTerms" | "subtitle">;

/** A row before its copy is loaded: Home counts rows without reading any names. */
type SourceChecklistDraft = {
  readonly describe: (locale: LocaleCode) => RowDescription;
} & Omit<SourceChecklistRow, keyof RowDescription>;

interface RowInput {
  readonly category: CategoryKey;
  readonly completed: boolean;
  readonly describe: SourceChecklistDraft["describe"];
  readonly entity: {
    readonly sources: readonly Source[];
    readonly visibility?: VisibilityCondition;
  };
  readonly extra?: Partial<SourceChecklistDraft>;
  readonly id: string;
  readonly reportCategory: keyof typeof FACT_FIELDS;
  readonly toggle: () => void;
}

const checklistRow = ({ entity, extra, toggle, ...row }: RowInput): SourceChecklistDraft => {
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
export type { RowDescription, SourceChecklistDraft, SourceChecklistRow };
