<script lang="ts">
  import { building } from "$app/env";
  import { replaceState } from "$app/navigation";
  import { page } from "$app/state";
  import { untrack } from "svelte";
  import { MediaQuery, SvelteSet, SvelteURL } from "svelte/reactivity";

  import AllCompleted from "#lib/components/all-completed.svelte";
  import LedgerIndex from "#lib/components/ledger/ledger-index.svelte";
  import LedgerNotice from "#lib/components/ledger/ledger-notice.svelte";
  import LedgerRow from "#lib/components/ledger/ledger-row.svelte";
  import LedgerSection from "#lib/components/ledger/ledger-section.svelte";
  import ShelfHeading from "#lib/components/shelf-heading.svelte";
  import SpoilerGuardDialog from "#lib/components/spoiler-guard-dialog.svelte";
  import { createCheckOff } from "#lib/controllers/check-off.svelte.js";
  import { useLedgerArrival } from "#lib/controllers/ledger-arrival.svelte.js";
  import { createLedgerPage } from "#lib/controllers/ledger-page.svelte.js";
  import { registerSourceFilters } from "#lib/controllers/source-filter-registration.svelte.js";
  import { trackerIndex } from "#lib/data/index.js";
  import { getAlmanacEntryVariant } from "#lib/data/item-variants.js";
  import { getAlmanacEntryNames, getName, nameCollator } from "#lib/data/names.js";
  import { isCategoryComplete } from "#lib/engine/categories.js";
  import { projectAlmanac } from "#lib/engine/projections/almanac.js";
  import { factKey } from "#lib/engine/provenance.js";
  import plural from "#lib/i18n/catalogs/plural.js";
  import { ledgerPlacement } from "#lib/presentation/ledger.js";
  import { buildBaseSegmentLookups } from "#lib/sources/segment-lookups.js";
  import { computeSpoileredStoreIds } from "#lib/sources/spoilered-stores.js";
  import { itemSprite } from "#lib/sprites/sprite-url.js";
  import { toolbarState } from "#lib/stores/toolbar-state.svelte.js";
  import { userState } from "#lib/stores/user-state.svelte.js";
  import type { LocaleCode } from "#lib/types/locale.js";
  import type { AlmanacCategoryId, ItemId } from "#lib/types/tracker-data.js";
  import { formatNumber } from "#lib/utils/format.js";
  import { matchesName, matchesTerms } from "#lib/utils/name-match.js";

  let { locale }: { locale: LocaleCode } = $props();

  /*
   * The sections the reader opened from their one-line entries. They're kept in the history
   * entry's state, so Back returns to the page as it was left and a fresh visit starts with none.
   */
  const opened = new SvelteSet<string>(untrack(() => page.state.almanacOpened ?? []));
  /*
   * Back returns to an entry whose saved folds already include what its link opened, so that link
   * doesn't open its section again over a fold the reader made. A later link opens normally.
   */
  let restoredHash = $state(
    untrack(() => (page.state.almanacOpened === undefined ? "" : page.url.hash.slice(1))),
  );
  // Phones open on the list of sections, as production & round 10 do; a tap opens one in place.
  const phone = new MediaQuery("max-width: 47.99rem", false);

  registerSourceFilters("almanac", () => trackerIndex.categorySourceTypes.almanac);

  const byName = (left: { name: string }, right: { name: string }): number =>
    nameCollator(locale).compare(left.name, right.name);

  const isCompleted = (id: ItemId): boolean => userState.state.progress.almanac.has(id);

  const checkOff = createCheckOff<ItemId, AlmanacCategoryId>({
    animateLeaving: false,
    category: "almanac",
    grouping: { hold: () => {} },
    isCompleted,
    toggle: (id) => {
      userState.toggleAlmanacItem(id);
    },
  });

  let lookups = $derived(
    buildBaseSegmentLookups(computeSpoileredStoreIds(userState.progressionState), locale),
  );
  const {
    restoringScroll,
    snapshot: ledger,
    visible,
  } = createLedgerPage(() => locale, {
    build: () => {
      const context = userState.progressContext;
      return projectAlmanac(context, { progressionState: context.progressionState })
        .sections.map((section) => ({
          canonicalIds: section.canonicalIds,
          id: section.id,
          name: getName("ui", section.id, locale),
          progress: section.progress,
          rows: section.rows
            .map((row) => {
              const names = getAlmanacEntryNames(row.entry, locale);
              return {
                ...ledgerPlacement(row.sources, context, {
                  completed: row.completed,
                  doable: row.doable,
                  spoilered: row.spoilered,
                }),
                key: row.canonicalId,
                name: names[0],
                names,
                obtainable: row.obtainable,
                variant: getAlmanacEntryVariant(row.entry, locale),
                visibility: row.item.visibility,
              };
            })
            .toSorted(byName),
        }))
        .toSorted(byName);
    },
    matches: (row) => {
      const query = toolbarState.searchQuery;
      return (
        row.names.some((name) => matchesName(name, query, locale)) ||
        matchesTerms(row.names, row.variant ? [row.variant] : [], { locale, query })
      );
    },
  });

  let hash = $derived(building ? "" : new SvelteURL(page.url.href).hash.slice(1));
  useLedgerArrival(() => (ledger.ready ? hash : ""), restoringScroll);
  let arrival = $derived(hash === restoredHash ? "" : hash);
  $effect(() => {
    if (hash !== untrack(() => restoredHash)) {
      restoredHash = "";
    }
  });

  // A hash link starts a new history entry, so the set is written again whenever the hash moves.
  $effect(() => {
    const ids = [...opened].toSorted();
    void hash;
    untrack(() => {
      const saved = (page.state.almanacOpened ?? []).toSorted();
      if (ids.join("\n") === saved.join("\n")) {
        return;
      }
      replaceState(page.url.href, { ...page.state, almanacOpened: ids });
    });
  });

  type Section = (typeof ledger.value)[number];
  const finished = ({ progress }: Section) => progress.completed >= progress.total;
  const shows = ({ rows }: Section) =>
    rows.some((row) => visible(row) && toolbarState.matchesSourceFilters(row.sources));

  // The page's own shelves: To do above, & finished sections on a Completed shelf below.
  let ordered = $derived([
    ...ledger.value.filter((section) => !finished(section)),
    ...ledger.value.filter((section) => finished(section)),
  ]);
  let sections = $derived(ordered.filter((section) => shows(section)));
  // The rail keeps every section, so a search or filter that empties one leaves the page's shape.
  let indexSections = $derived(
    ordered.map((section) => {
      const { id, name, progress } = section;
      return { id, muted: !shows(section), name, progress };
    }),
  );
  let unfinished = $derived(sections.filter((section) => !finished(section)));
  let completed = $derived(sections.filter((section) => finished(section)));

  const sectionCount = (count: number): string => {
    const label = formatNumber(count, locale);
    return plural(count, [`${label} section`, `${label} sections`]);
  };
</script>

<SpoilerGuardDialog guard={checkOff.guard} />
<LedgerNotice changed={ledger.needsRefresh} onRefresh={ledger.refresh} />
<LedgerIndex sections={indexSections}>
  {#each ordered as section (section.id)}
    {const { id, name, rows, canonicalIds, progress } = $derived(section)}
    {#if id === unfinished[0]?.id}
      <ShelfHeading
        class="running-head"
        shelf="todo"
        note={sectionCount(unfinished.length)}
        level={2}
      />
    {/if}
    {#if id === completed[0]?.id}
      <ShelfHeading
        class="running-head finished-sections"
        shelf="completed"
        note={sectionCount(completed.length)}
        explains={false}
        level={2}
      />
    {/if}
    <LedgerSection
      categoryDetails
      {id}
      {locale}
      {name}
      {progress}
      {rows}
      {visible}
      divider={id !== unfinished[0]?.id && id !== completed[0]?.id}
      folded={finished(section) || phone.current}
      openOnArrival={arrival === id}
      bind:open={
        () => opened.has(id) || !(finished(section) || phone.current),
        (value) => {
          if (value) opened.add(id);
          else opened.delete(id);
        }
      }
    >
      {#snippet row(
        placement,
        shelf,
        columns,
        discovery,
        highlighted,
        _active,
        _onFind,
        searchMiss,
      )}
        {const { key, name: itemName, variant, visibility } = $derived(placement)}
        <LedgerRow
          category="almanac"
          {columns}
          completed={isCompleted(key)}
          {discovery}
          fact={factKey("almanac", key)}
          {highlighted}
          id={key}
          lookups={{ ...lookups, entityVisibility: visibility }}
          name={itemName}
          {placement}
          reportCategory="almanac-item"
          {shelf}
          sprite={itemSprite(key)}
          subtitle={variant}
          {variant}
          {searchMiss}
          onToggle={(covered) => {
            checkOff.onToggle(
              {
                id: key,
                name: itemName,
                sectionChecks: [() => canonicalIds.every(isCompleted)],
                sectionKey: id,
                visibility,
              },
              covered,
            );
          }}
        />
      {/snippet}
    </LedgerSection>
  {/each}
</LedgerIndex>
<AllCompleted isAllCompleted={isCategoryComplete("almanac", userState.progressContext)} />

<style>
  /* A running head, “To do · 11 sections”, over each of the page's shelves of sections. */
  :global(.running-head) {
    margin-block-end: 0.25rem;
  }

  :global(.running-head .shelf-heading__note) {
    margin-inline-start: 0;
  }

  :global(.running-head .shelf-heading__note)::before {
    margin-inline: 0.5ch;
    content: "·";
  }

  /* Set apart from the last open section by the same gap a sprig divider takes. */
  :global(.finished-sections) {
    margin-block: 3rem 0.5rem;
    padding-block-start: 0.75rem;
    border-block-start: 1px dashed var(--color-rule);
  }
</style>
