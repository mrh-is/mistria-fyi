<script lang="ts">
  import { tick } from "svelte";

  let { changed, onRefresh }: { changed: boolean; onRefresh: () => void } = $props();

  /** The reading line sits a third of the way down the screen. */
  const READING_LINE = 3;

  /** The heading of the section the reader is in: the last one to start above a third down. */
  const readingHeading = (): HTMLElement | undefined => {
    const headings = [
      ...document.querySelectorAll<HTMLElement>(
        "[data-ledger-content]:not([inert] *) [data-ledger-section] h3[tabindex='-1']",
      ),
    ].filter((heading) => heading.checkVisibility());
    const line = globalThis.innerHeight / READING_LINE;
    const below = headings.findIndex(
      (heading) => (heading.closest("section") ?? heading).getBoundingClientRect().top > line,
    );
    return below === -1 ? headings.at(-1) : headings[Math.max(0, below - 1)];
  };

  /*
   * The button leaves with the notice, so hand focus to the section the reader is in. Moving it
   * first lets a page's own focus fallback keep it there if the refresh moves that section.
   */
  const refresh = async (event: MouseEvent): Promise<void> => {
    if (event.currentTarget !== document.activeElement) {
      onRefresh();
      return;
    }
    readingHeading()?.focus({ preventScroll: true });
    onRefresh();
    await tick();
    if (document.activeElement === document.body) {
      const target =
        readingHeading() ?? document.querySelector<HTMLElement>("[data-toolbar-search] input");
      target?.focus({ preventScroll: true });
    }
  };
</script>

<!-- The ledger index measures this, so sticky heads & the rail sit below it while it shows. -->
<div class="ledger-notice" data-ledger-notice aria-live="polite">
  {#if changed}
    <span>Your progress or the day changed.</span>
    <button type="button" onclick={(event) => void refresh(event)}>Refresh shelves</button>
  {/if}
</div>

<style>
  .ledger-notice:not(:empty) {
    position: sticky;
    top: var(--ledger-header-height, 3.25rem);
    z-index: calc(var(--z-page-header) + 1);
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    padding-inline: 0.75rem;
    border-block-end: 1px solid var(--color-ink-hairline);
    background: var(--color-paper-raised);
    font-size: var(--text-sm);
  }

  button {
    min-block-size: 44px;
    color: var(--color-guide-voice);
    text-decoration: underline;
  }
</style>
