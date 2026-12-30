import { useLedgerScroll } from "#lib/controllers/ledger-scroll.svelte.js";
import { createLedgerSnapshot } from "#lib/controllers/ledger-snapshot.svelte.js";
import { registerPageSearch } from "#lib/controllers/page-search.svelte.js";
import { filteredCounts } from "#lib/engine/shelves.js";
import type { ShelfRow } from "#lib/engine/shelves.js";
import { ledgerShelf } from "#lib/presentation/ledger.js";
import type { LedgerPlacement } from "#lib/presentation/ledger.js";
import { toolbarState } from "#lib/stores/toolbar-state.svelte.js";
import { userState } from "#lib/stores/user-state.svelte.js";
import type { LocaleCode } from "#lib/types/locale.js";

interface PageRow extends LedgerPlacement {
  readonly counted?: boolean;
  readonly key: string;
  readonly obtainable: boolean;
}

interface PageSection {
  readonly rows: readonly PageRow[];
  readonly spoilered?: boolean;
}

interface LedgerPageOptions<Section extends PageSection> {
  readonly build: () => readonly Section[];
  /** Leave rows behind a spoiler cover out of the filter panel's counts. */
  readonly excludeCoveredFromFilterCounts?: boolean;
  readonly matches: (row: Section["rows"][number]) => boolean;
  readonly scrollKey?: string;
}

/** One fact's row for the filter counts, joined with its other placements on the page. */
const joinPlacements = (row: PageRow, previous: ShelfRow | undefined): ShelfRow => {
  const shown = toolbarState.matchesSourceFilters(row.sources);
  const doable = shown && ledgerShelf(row, toolbarState.showsSource) === "todo";
  return {
    completed: row.completed,
    doable: doable || previous?.doable === true,
    doableAnywhere: row.doable || previous?.doableAnywhere === true,
    shown: shown || previous?.shown === true,
    sourceDisclosure: { hiddenCount: row.hiddenCount, visibleSources: row.visibleSources },
  };
};

const createLedgerPage = <Section extends PageSection>(
  readLocale: () => LocaleCode,
  {
    build,
    excludeCoveredFromFilterCounts = false,
    matches,
    scrollKey = "almanac",
  }: LedgerPageOptions<Section>,
): {
  restoringScroll: () => boolean;
  snapshot: ReturnType<typeof createLedgerSnapshot<Section>>;
  visible: (row: Section["rows"][number]) => boolean;
} => {
  const snapshot = createLedgerSnapshot(readLocale, build);
  const restoringScroll = useLedgerScroll(`ledger-scroll:${scrollKey}`);

  const visible = (row: Section["rows"][number]): boolean =>
    (row.obtainable || toolbarState.showUnobtainable) &&
    (!toolbarState.searchQuery ||
      ((!row.spoilered || userState.state.showSpoilers) && matches(row)));

  const isCounted = (row: Section["rows"][number]): boolean =>
    row.counted !== false &&
    visible(row) &&
    !(excludeCoveredFromFilterCounts && row.spoilered && !userState.state.showSpoilers);

  registerPageSearch(() => {
    const facts: Partial<Record<string, ShelfRow>> = {};
    const sections = snapshot.value.filter(
      ({ spoilered }) => spoilered !== true || userState.state.showSpoilers,
    );
    for (const row of sections
      .flatMap((section) => section.rows)
      .filter((candidate) => isCounted(candidate))) {
      facts[row.key] = joinPlacements(row, facts[row.key]);
    }
    const rows = Object.values(facts).filter((row) => row !== undefined);
    return { filtered: filteredCounts(rows), visible: rows.filter(({ shown }) => shown).length };
  });

  return { restoringScroll, snapshot, visible };
};

export { createLedgerPage };
