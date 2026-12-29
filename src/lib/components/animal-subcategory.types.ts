import type { CategoryProgress } from "#lib/engine/progress.js";
import type { ShelfRow } from "#lib/engine/shelves.js";
import type { ReportCategory } from "#lib/feedback/types.js";
import type { SegmentLookups } from "#lib/sources/source-segments/segments.js";
import type { Source } from "#lib/types/acquisition.js";
import type { LocaleCode } from "#lib/types/locale.js";
import type { AnimalId, AnyId } from "#lib/types/tracker-data.js";

interface AnimalSubcategoryProps<Id extends AnyId> {
  readonly completionCheck: (animalId: AnimalId, itemId: Id) => boolean;
  /** The progress field the rows' facts live in. */
  readonly factField: "animalCosmetics" | "animals";
  readonly hasDisplayableItem: (animalId: AnimalId) => boolean;
  readonly isAnimalComplete: (animalId: AnimalId) => boolean;
  readonly locale: LocaleCode;
  readonly lookups?: Omit<SegmentLookups, "entityVisibility">;
  readonly name: string;
  readonly reportCategory: ReportCategory;
  readonly sectionConfig: (animalId: AnimalId) => AnimalSubcategorySectionConfig<Id>;
  readonly toggleCompletion: (animalId: AnimalId, itemId: Id) => void;
}

interface AnimalSubcategoryRowProps<Id extends AnyId> extends ShelfRow {
  readonly id: Id;
  readonly name: string;
  readonly sources: readonly Source[];
  readonly spoilered: boolean;
  readonly subtitle?: string;
}

interface AnimalSubcategorySectionConfig<Id extends AnyId> {
  readonly displayableItemCount: number;
  readonly isVisible: boolean;
  /** Every item the animal has that matches the search, for the page's filter note. */
  readonly matchingRows: readonly ShelfRow[];
  /** Every item the animal has, whatever the page shows. */
  readonly progress: CategoryProgress;
  readonly visibleItems: readonly AnimalSubcategoryRowProps<Id>[];
}

export type { AnimalSubcategoryProps, AnimalSubcategoryRowProps, AnimalSubcategorySectionConfig };
