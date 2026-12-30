import type { SourceChecklistRow } from "#lib/controllers/source-checklist/checklist-row.js";
import type { CategoryProgress, ProgressContext } from "#lib/engine/progress.js";
import { countShelfRows } from "#lib/engine/shelves.js";
import type { ShelfRow } from "#lib/engine/shelves.js";
import { sourceLedgerPlacement } from "#lib/presentation/ledger.js";
import type { LedgerPlacement } from "#lib/presentation/ledger.js";
import type { SourceSection } from "#lib/presentation/source-groups.js";

/** One entry's row at one of the places it comes from. */
interface SourceRow extends LedgerPlacement {
  readonly counted: boolean;
  readonly entry: SourceChecklistRow;
  readonly key: string;
  readonly obtainable: boolean;
}

interface RowSection {
  readonly rows: readonly SourceRow[];
  readonly spoilered: boolean;
}

const toSourceRow = (
  placement: SourceSection<SourceChecklistRow>["rows"][number],
  ctx: ProgressContext,
): SourceRow => ({
  counted: placement.counted,
  entry: placement.entry,
  key: placement.entry.key,
  obtainable: placement.entry.obtainable,
  ...sourceLedgerPlacement(placement, ctx),
});

/** The rows that count toward progress, leaving out sections that are still a spoiler. */
const countedRows = (sections: readonly RowSection[]): SourceRow[] =>
  sections
    .filter(({ spoilered }) => !spoilered)
    .flatMap(({ rows }) => rows)
    .filter(({ counted }) => counted);

/** How many different facts the rows hold, since one fact can sit at several places. */
const countFacts = (rows: readonly SourceRow[]): number => new Set(rows.map(({ key }) => key)).size;

const sourceProgress = (sections: readonly RowSection[]): CategoryProgress => {
  const facts = new Map<string, ShelfRow>();
  for (const { completed, doable, key } of countedRows(sections)) {
    const doableSomewhere = doable || facts.get(key)?.doable === true;
    facts.set(key, {
      completed,
      doable: doableSomewhere,
      doableAnywhere: doableSomewhere,
      shown: true,
      sourceDisclosure: { hiddenCount: 0, visibleSources: [] },
    });
  }
  return countShelfRows([...facts.values()]);
};

export { countedRows, countFacts, sourceProgress, toSourceRow };
export type { SourceRow };
