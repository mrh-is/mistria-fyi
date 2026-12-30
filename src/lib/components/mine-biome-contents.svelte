<script lang="ts">
  import LedgerRow from "#lib/components/ledger/ledger-row.svelte";
  import SpoilerGuardDialog from "#lib/components/spoiler-guard-dialog.svelte";
  import { createRowCheckOff } from "#lib/controllers/check-off.svelte.js";
  import type { SourceChecklistRow } from "#lib/controllers/source-checklist/checklist-row.js";
  import { captureUndoFocus, showUndoToast } from "#lib/effects/undo-toast.js";
  import { isDoableToday } from "#lib/engine/availability.js";
  import { isConditionVisible } from "#lib/engine/visibility/conditions.js";
  import { ledgerPlacement, ledgerShelf } from "#lib/presentation/ledger.js";
  import { buildBaseSegmentLookups } from "#lib/sources/segment-lookups.js";
  import { computeSpoileredStoreIds } from "#lib/sources/spoilered-stores.js";
  import { itemSprite } from "#lib/sprites/sprite-url.js";
  import { toolbarState } from "#lib/stores/toolbar-state.svelte.js";
  import { userState } from "#lib/stores/user-state.svelte.js";
  import type { LocaleCode } from "#lib/types/locale.js";

  let {
    locale,
    rows,
  }: {
    locale: LocaleCode;
    rows: SourceChecklistRow[];
  } = $props();

  const checkOff = createRowCheckOff<string>({ animateLeaving: false });
  let lookups = $derived(
    buildBaseSegmentLookups(computeSpoileredStoreIds(userState.progressionState), locale),
  );
  let entries = $derived(
    rows.map((row) => {
      const { sources } = row;
      const context = userState.progressContext;
      return {
        placement: {
          ...ledgerPlacement(sources, context, {
            completed: row.completed,
            doable: isDoableToday({ sources, visibility: row.visibility }, context),
            spoilered: !isConditionVisible(row.visibility, context.progressionState),
          }),
          key: row.key,
        },
        row,
      };
    }),
  );

  const toggle = (row: SourceChecklistRow, covered: boolean): void => {
    const focus = captureUndoFocus();
    checkOff.run({
      category: row.category,
      covered,
      finish: (undo) => {
        const completed = !row.completed;
        showUndoToast(row.name, completed, { covered, focus, onUndo: undo });
        return completed;
      },
      hold: () => {},
      id: row.key,
      name: row.name,
      needsGuard: !row.completed && !isConditionVisible(row.visibility, userState.progressionState),
      toggle: row.toggle,
      visibility: row.visibility,
    });
  };
</script>

<SpoilerGuardDialog guard={checkOff.guard} />
<ul class="biome-rows">
  {#each entries as { row, placement } (row.key)}
    <LedgerRow
      category="mines"
      columns={[]}
      completed={row.completed}
      discovery={false}
      fact={row.fact}
      highlighted={false}
      id={row.id}
      {lookups}
      name={row.name}
      onToggle={(covered) => toggle(row, covered)}
      {placement}
      reportCategory={row.reportCategory}
      shelf={ledgerShelf(placement, toolbarState.showsSource)}
      sprite={row.sprite ? itemSprite(row.sprite) : undefined}
      variant={row.subtitle}
    />
  {/each}
</ul>

<style>
  .biome-rows {
    min-inline-size: 0;
    padding: 0;
    list-style: none;
  }
</style>
