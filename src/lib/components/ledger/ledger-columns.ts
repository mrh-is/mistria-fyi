import type { SourceFilterId } from "#lib/data/source-filters.js";
import { ledgerColumn, ledgerColumnFamily } from "#lib/presentation/ledger.js";
import type { LedgerColumn, LedgerPlacement } from "#lib/presentation/ledger.js";
import type { Source } from "#lib/types/acquisition.js";
import { codePoints } from "#lib/utils/code-points.js";

interface ColumnOptions {
  /** Give a museum wing, a bundle, & a price their own columns. */
  readonly categoryDetails: boolean;
  /** The family the section's place already names, which needs no column. */
  readonly contextualFamily?: SourceFilterId;
  /** A place prints only the alternate sources that cover enough of its shelf. */
  readonly isPlace: boolean;
  readonly showsSource: (source: Source) => boolean;
}

const MAX_COLUMNS = 3;
/** In a place, an alternate source earns a column when it covers a quarter of the shelf. */
const PLACE_SHARE = 0.25;

const rowColumns = (
  { visibleSources }: LedgerPlacement,
  { categoryDetails, showsSource }: ColumnOptions,
): ReadonlySet<LedgerColumn> =>
  new Set(
    visibleSources
      .filter((source) => showsSource(source))
      .map((source) => ledgerColumn(source, categoryDetails))
      .filter((column) => column !== undefined),
  );

/** The source columns a shelf's table prints, most common first. */
const timetable = (
  entries: readonly LedgerPlacement[],
  options: ColumnOptions,
): readonly LedgerColumn[] => {
  const counts = new Map<LedgerColumn, number>();
  for (const column of entries.flatMap((entry) => [...rowColumns(entry, options)])) {
    if (ledgerColumnFamily(column) !== options.contextualFamily) {
      counts.set(column, (counts.get(column) ?? 0) + 1);
    }
  }
  // Keep the most common alternative even if none covers enough of a place.
  return [...counts]
    .toSorted(
      ([left, leftCount], [right, rightCount]) =>
        rightCount - leftCount || left.localeCompare(right),
    )
    .slice(0, MAX_COLUMNS)
    .filter(
      ([, count], rank) => !options.isPlace || rank === 0 || count >= entries.length * PLACE_SHARE,
    )
    .map(([column]) => column);
};

/**
 * Whether a family's column head can highlight anything: only when it picks out some of the
 * shelf's rows, not none or all of them.
 */
const picksOut = (
  entries: readonly LedgerPlacement[],
  column: LedgerColumn,
  options: ColumnOptions,
): boolean => {
  const count = entries.filter((entry) => rowColumns(entry, options).has(column)).length;
  return count > 0 && count < entries.length;
};

/**
 * The wide table's tracks: checkbox, sprite, name, each source, discovery, & the slack. Source
 * columns grow toward 20rem before the slack takes any width, so cells wrap only when the page
 * runs out of room.
 */
const gridTracks = (columns: number, discovery: boolean): string =>
  [
    "var(--ledger-check-size, 44px) 30px minmax(12rem, 20rem)",
    ...Array.from({ length: columns }, () => "minmax(7rem, 20rem)"),
    discovery ? "6rem" : "",
    "minmax(0, 1fr)",
  ]
    .filter(Boolean)
    .join(" ");

const SPRIG_COUNT = 6;
const SPRIG_HASH = { multiplier: 31, seed: 7 };

/** A stable sprig per section, so filtering never reshuffles them. */
const sprigFor = (section: string): number =>
  codePoints(section).reduce(
    (hash, point) => (hash * SPRIG_HASH.multiplier + point) >>> 0,
    SPRIG_HASH.seed,
  ) % SPRIG_COUNT;

export { gridTracks, picksOut, rowColumns, sprigFor, timetable };
export type { ColumnOptions };
