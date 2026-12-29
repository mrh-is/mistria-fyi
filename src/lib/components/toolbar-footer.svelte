<script lang="ts">
  import { afterNavigate } from "$app/navigation";
  import { page } from "$app/state";
  import IconClock from "@tabler/icons-svelte-runes/icons/clock";
  import IconFilter from "@tabler/icons-svelte-runes/icons/filter";
  import IconMessageReport from "@tabler/icons-svelte-runes/icons/message-report";
  import IconPlugConnected from "@tabler/icons-svelte-runes/icons/plug-connected";
  import IconRotate from "@tabler/icons-svelte-runes/icons/rotate";
  import IconSearch from "@tabler/icons-svelte-runes/icons/search";
  import IconSettings from "@tabler/icons-svelte-runes/icons/settings";
  import { flushSync, onDestroy, tick, untrack } from "svelte";
  import { prefersReducedMotion } from "svelte/motion";
  import { fade } from "svelte/transition";

  import ClockPanel from "#lib/components/clock-panel.svelte";
  import FeedbackPanel from "#lib/components/feedback-panel.svelte";
  import FilterPanel from "#lib/components/filter-panel.svelte";
  import FoldoutPanel from "#lib/components/foldout-panel.svelte";
  import { Icon } from "#lib/components/icon/index.js";
  import PanelOverlay from "#lib/components/panel-overlay.svelte";
  import QuickSettingsPanel from "#lib/components/quick-settings-panel.svelte";
  import SyncStatusPanel from "#lib/components/sync/sync-status-panel.svelte";
  import { Input } from "#lib/components/ui/input/index.js";
  import { trackingReminders } from "#lib/controllers/tracking-reminders.svelte.js";
  import { getName } from "#lib/data/names.js";
  import type { PageMetadata } from "#lib/data/page-metadata.js";
  import { getFeedbackContext } from "#lib/feedback/context.svelte.js";
  import { stripLocale } from "#lib/i18n/locale-path.js";
  import { toolbarState } from "#lib/stores/toolbar-state.svelte.js";
  import { userState } from "#lib/stores/user-state.svelte.js";
  import { syncCourier } from "#lib/sync/courier-state.svelte.js";
  import { syncReceiver } from "#lib/sync/receiver-state.svelte.js";
  import { seasonLabel, weatherLabel } from "#lib/utils/format.js";

  type ActivePanel = "clock" | "feedback" | "settings" | "sync" | "visibility" | undefined;

  // The root layout resolves `metadata` (including the error-page fallback) and passes it down, so
  // this never reads `page.data.metadata`, which is absent when no `+page.ts` load ran.
  let { metadata }: { metadata: PageMetadata } = $props();

  const feedbackContext = getFeedbackContext();
  // Route matching below is keyed by the unprefixed route, not the locale-prefixed browser URL.
  let pathname = $derived(stripLocale(page.url.pathname));
  let toolbar = $derived(metadata.toolbar === "hidden" ? undefined : metadata.toolbar);
  let toolbarAccent = $derived(metadata.accent);

  let syncing = $derived(userState.syncLane !== undefined);
  let syncSpeaksUp = $derived(
    syncReceiver.needsALook || syncReceiver.gapDays !== undefined || syncCourier.speaksUp,
  );
  let syncStatusLabel = $derived.by(() => {
    const { trouble, upload } = syncCourier.status;
    if (syncReceiver.status.kind === "unreadable" || trouble === "unreadable") {
      return /* @wc-include */ "can’t read the save file";
    }
    if (
      syncReceiver.needsALook ||
      trouble === "moved" ||
      trouble === "reallow" ||
      upload === "refused" ||
      upload === "update"
    ) {
      return /* @wc-include */ "needs a look";
    }
    if (syncReceiver.gapDays !== undefined) {
      return /* @wc-include */ "no new saves in a while";
    }
    if (syncReceiver.status.kind === "paused" || upload === "paused") {
      return /* @wc-include */ "paused";
    }
    return syncReceiver.status.kind === "unreachable" || upload === "unreachable"
      ? /* @wc-include */ "can’t connect"
      : /* @wc-include */ "up to date";
  });

  let activePanel = $state<ActivePanel>();
  let panelElement = $state<HTMLElement>();
  let panelOpener: HTMLElement | undefined;

  $effect(() => {
    if (feedbackContext.errorReportRequest) {
      untrack(() => {
        panelOpener =
          document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
        activePanel = "feedback";
      });
    }
  });

  $effect(() => {
    toolbarState.filterPanelAvailable = Boolean(toolbar?.filter);
    return () => {
      toolbarState.filterPanelAvailable = false;
    };
  });

  const togglePanel = (panel: Exclude<ActivePanel, undefined>): void => {
    if (activePanel === panel) {
      closePanel();
      return;
    }
    panelOpener =
      document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
    activePanel = panel;
    if (panel === "clock") {
      trackingReminders.clearClockHint();
    }
    if (panel !== "feedback") {
      void afterTick(() => {
        if (activePanel === panel) {
          panelElement?.querySelector<HTMLElement>("button, a")?.focus();
        }
      });
    }
  };

  const afterTick = async (run: () => void): Promise<void> => {
    await tick();
    run();
  };

  const closePanel = (restoreFocus = true): void => {
    if (activePanel === undefined) {
      return;
    }
    activePanel = undefined;
    const focusTarget = panelOpener;
    panelOpener = undefined;
    if (restoreFocus) {
      void afterTick(() => {
        if (activePanel === undefined && !toolbarState.searchOpen && focusTarget?.isConnected) {
          focusTarget.focus();
        }
      });
    }
  };

  // Another component, like the empty-state link, asked for the filter panel.
  $effect(() => {
    if (toolbarState.filterPanelRequest === 0) {
      return;
    }
    untrack(() => {
      if (toolbar?.filter && activePanel !== "visibility") {
        togglePanel("visibility");
      }
    });
  });

  // Keeps toasts (an Undo, say) from covering the open panel's controls. The fixed panel's
  // `offsetTop` is viewport-relative and ignores its fly-in transform, unlike the bounding box.
  $effect(() => {
    const panel = panelElement;
    if (!panel) {
      return;
    }
    const measure = (): void => {
      toolbarState.panelClearance = Math.max(0, globalThis.innerHeight - panel.offsetTop);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(panel);
    globalThis.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      globalThis.removeEventListener("resize", measure);
      toolbarState.panelClearance = 0;
    };
  });

  // Stopping, here or in another tab, leaves the sync panel nothing to say.
  $effect(() => {
    if (!syncing && activePanel === "sync") {
      closePanel(false);
    }
  });

  afterNavigate(({ shallow }) => {
    if (shallow) {
      return;
    }
    closePanel(false);
    feedbackContext.errorReportRequest = undefined;
    clearTimeout(debounceTimer);
    feedbackContext.reset();
  });

  const isOverlayActive = (): boolean => activePanel !== undefined || feedbackContext.isPicking;

  let searchInput = $state<HTMLInputElement>();
  let searchOpener: HTMLElement | undefined;
  let debounceTimer: ReturnType<typeof setTimeout> | undefined;
  onDestroy(() => clearTimeout(debounceTimer));

  const closeSearch = (): void => {
    clearTimeout(debounceTimer);
    toolbarState.closeSearch();
    const focusTarget = searchOpener;
    searchOpener = undefined;
    void afterTick(() => {
      const restoredTarget = focusTarget?.isConnected
        ? focusTarget
        : document.querySelector<HTMLElement>("[data-toolbar-search-trigger]");
      restoredTarget?.focus();
    });
  };

  /** Waits for a pause in typing before the page filters. */
  const SEARCH_DEBOUNCE_MS = 200;

  const handleSearchInput = (event: Event): void => {
    const target = event.target as HTMLInputElement;
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      toolbarState.setSearchQuery(target.value);
    }, SEARCH_DEBOUNCE_MS);
  };

  const openSearch = (): void => {
    closePanel();
    searchOpener =
      document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
    toolbarState.openSearch();
    flushSync();
    searchInput?.focus();
  };

  let filtersActive = $derived(
    toolbarState.isSourceFilterNarrowing ||
      (toolbarState.hasAlmanacFilters && toolbarState.showUnobtainable),
  );

  const resetFilters = (): void => {
    toolbarState.resetSourceFilters();
    toolbarState.showUnobtainable = false;
    announceFilters();
  };
  let filterStatus = $state("");
  const announceFilters = (): void => {
    filterStatus = filtersActive ? "Filters applied" : "All filters cleared";
  };

  export { isOverlayActive };
</script>

{#if toolbar}
  {#key pathname}
    {#key feedbackContext.errorReportRequest}
      <FeedbackPanel
        accentColor={toolbarAccent}
        initialMessage={feedbackContext.errorReportRequest?.message}
        allowSyncLog={feedbackContext.errorReportRequest === undefined}
        open={activePanel === "feedback"}
        onClose={closePanel}
        pickerEnabled
        restoreFocus={activePanel === undefined && !toolbarState.searchOpen}
      />
    {/key}
  {/key}

  <nav
    aria-label="Field guide tools"
    class="pointer-events-none fixed right-0 bottom-safe-offset-3 left-0 z-[var(--z-toolbar)] mx-auto max-w-lg px-3"
    style="--primary: {toolbarAccent}; --ring: {toolbarAccent}"
    hidden={feedbackContext.isPicking}
  >
    {#if toolbarState.searchOpen}
      <div class="search-bar pointer-events-auto flex items-center gap-2 p-1 shadow-lg">
        <div class="relative flex-1">
          <IconSearch
            class="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <label class="sr-only" for="tracker-search">Search items</label>
          <Input
            bind:ref={searchInput}
            class="min-h-11 px-9"
            id="tracker-search"
            placeholder="Search items…"
            type="text"
            value={toolbarState.searchQuery}
            oninput={handleSearchInput}
          />
          {#if toolbarState.searchQuery}
            <button
              class="absolute top-1/2 right-0 flex size-11 -translate-y-1/2 items-center justify-center text-muted-foreground hover:text-foreground"
              type="button"
              aria-label="Clear search"
              onclick={() => {
                toolbarState.setSearchQuery("");
              }}
            >
              ×
            </button>
          {/if}
        </div>
        <button
          class="min-h-11 px-2 font-controls text-xs text-muted-foreground hover:text-foreground"
          type="button"
          onclick={closeSearch}
        >
          {getName("ui", "cancel", page.data.locale)}
        </button>
      </div>
    {:else}
      <div class="flex items-end justify-between gap-3">
        <div class="flex items-center gap-1.5">
          <button
            class="floating-tool {activePanel === 'settings' ? 'floating-tool--active' : ''}"
            type="button"
            aria-label="Quick settings"
            aria-expanded={activePanel === "settings"}
            aria-controls="quick-settings-panel"
            onclick={() => {
              togglePanel("settings");
            }}
          >
            <IconSettings class="size-5 transition-transform motion-reduce:transition-none" />
          </button>
          <button
            class="floating-tool {activePanel === 'feedback' ? 'floating-tool--active' : ''}"
            type="button"
            aria-label="Send feedback"
            aria-expanded={activePanel === "feedback"}
            onclick={() => {
              togglePanel("feedback");
            }}
          >
            <IconMessageReport class="size-5" />
          </button>
          {#if syncing}
            <div class="sync-tool">
              {#if syncReceiver.gapDays !== undefined && activePanel !== "sync"}
                <p class="sync-tool__slip">
                  {`Haven’t heard from your game in ${syncReceiver.gapDays} days`}
                </p>
              {/if}
              <button
                class="floating-tool {activePanel === 'sync' ? 'floating-tool--active' : ''}"
                type="button"
                aria-label={`Save file sync: ${syncStatusLabel}`}
                aria-expanded={activePanel === "sync"}
                aria-controls="sync-status-panel"
                onclick={() => {
                  togglePanel("sync");
                }}
              >
                <IconPlugConnected class="size-5" />
                {#if syncSpeaksUp}<span class="sync-tool__dot" aria-hidden="true"></span>{/if}
              </button>
            </div>
          {/if}
        </div>

        <div class="flex items-center gap-1.5">
          {#if toolbar.search}
            <button
              class="floating-tool"
              type="button"
              aria-label="Search"
              data-toolbar-search-trigger
              onclick={openSearch}
            >
              <IconSearch class="size-5" />
            </button>
          {/if}
          {#if toolbar.filter}
            <button
              class="floating-tool {activePanel === 'visibility'
                ? 'floating-tool--active'
                : filtersActive
                  ? 'floating-tool--filtered'
                  : ''}"
              type="button"
              aria-label="Visibility filters"
              aria-expanded={activePanel === "visibility"}
              aria-controls="filter-panel"
              onclick={() => {
                togglePanel("visibility");
              }}
            >
              <IconFilter class="size-5" />
            </button>
          {/if}
          {#if toolbar.clock}
            <button
              class="floating-tool floating-tool--tabbed {activePanel === 'clock'
                ? 'floating-tool--active'
                : ''}"
              type="button"
              aria-label={
                trackingReminders.clockHint
                  ? `Season & weather: ${seasonLabel(userState.state.worldState.season, page.data.locale)}, ${weatherLabel(
                      userState.state.worldState.weather,
                      userState.state.worldState.season,
                    )}. This sorts your lists; set today’s day.`
                  : `Season & weather: ${seasonLabel(userState.state.worldState.season, page.data.locale)}, ${weatherLabel(
                      userState.state.worldState.weather,
                      userState.state.worldState.season,
                    )}`
              }
              aria-expanded={activePanel === "clock"}
              aria-controls="clock-panel"
              onclick={() => {
                togglePanel("clock");
              }}
            >
              <IconClock class="size-5" />
              {#if trackingReminders.clockHint}
                <span class="clock-tool__dot" data-clock-dot aria-hidden="true"></span>
              {/if}
              <!-- Sits behind the button's edge, at the screen's edge. -->
              <span class="clock-tab" data-clock-tab aria-hidden="true">
                <Icon.Season season={userState.state.worldState.season} class="size-3" />
                <Icon.Weather
                  season={userState.state.worldState.season}
                  weather={userState.state.worldState.weather}
                  class="size-3"
                />
              </span>
            </button>
          {/if}
        </div>
      </div>
    {/if}
  </nav>

  {#if
    activePanel === "clock" ||
    activePanel === "settings" ||
    activePanel === "visibility" ||
    activePanel === "sync"
  }
    <PanelOverlay
      bind:element={panelElement}
      animateOut
      closeLabel="Close panel"
      onClose={closePanel}
      style="--primary: {toolbarAccent}; --ring: {toolbarAccent}"
    >
      {#if activePanel === "settings"}
        <FoldoutPanel id="quick-settings-panel" title="Quick settings" onClose={closePanel}>
          <QuickSettingsPanel />
        </FoldoutPanel>
      {:else if activePanel === "clock"}
        <FoldoutPanel id="clock-panel" title="Season & weather" onClose={closePanel}>
          <ClockPanel />
        </FoldoutPanel>
      {:else if activePanel === "sync"}
        <FoldoutPanel id="sync-status-panel" title="Save file sync" onClose={closePanel}>
          <SyncStatusPanel />
        </FoldoutPanel>
      {:else}
        <FoldoutPanel id="filter-panel" title="Filters" onClose={closePanel}>
          {#snippet headerActions()}
            {#if filtersActive}
              <button
                class="text-fg-amber focus-visible:outline-fg-amber flex min-h-11 items-center gap-1.5 px-2 font-controls text-3xs hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-4"
                type="button"
                onclick={resetFilters}
                transition:fade={{ duration: prefersReducedMotion.current ? 0 : 120 }}
              >
                <IconRotate class="size-3.5" /><!-- @wc-context: toolbar reset filters -->Reset
              </button>
            {/if}
          {/snippet}
          <FilterPanel onFilterChange={announceFilters} />
        </FoldoutPanel>
      {/if}
    </PanelOverlay>
  {/if}

  <p class="sr-only" role="status" aria-live="polite">{filterStatus}</p>
{/if}

<style>
  .search-bar,
  .floating-tool {
    border: 1px solid color-mix(in srgb, var(--color-ink-hairline) 48%, transparent);
    border-radius: var(--radius-md);
    background: var(--color-paper-raised);
  }

  .floating-tool :global(svg) {
    transition: transform 150ms ease-out;
  }

  .floating-tool {
    display: flex;
    min-width: 44px;
    min-height: 44px;
    align-items: center;
    justify-content: center;
    color: var(--color-ink-muted);
    box-shadow: var(--shadow-medium);
    pointer-events: auto;
    transition:
      box-shadow 150ms ease-out,
      color 150ms ease-out,
      transform 150ms ease-out;
  }

  .floating-tool--tabbed {
    position: relative;
    margin-right: 20px;
  }

  .clock-tab {
    position: absolute;
    /* Offsets start inside the button's 1px border, so these sit 2px in from its outer edge. */
    top: 1px;
    bottom: 1px;
    left: 100%;
    z-index: -1;
    display: grid;
    width: 20px;
    place-items: center;
    align-content: center;
    gap: 2px;
    border: 1px solid color-mix(in srgb, var(--color-ink-hairline) 48%, transparent);
    border-left: 0;
    border-radius: 0 var(--radius-md) var(--radius-md) 0;
    background: var(--color-paper-sunken);
    color: var(--color-ink-muted);
  }

  .floating-tool:is(:hover, :focus-visible),
  .floating-tool--active {
    color: var(--primary);
    box-shadow: var(--shadow-large);
    outline: 2px solid var(--primary);
    outline-offset: 2px;
    transform: translateY(-2px);
  }

  .sync-tool {
    position: relative;
    pointer-events: auto;
  }

  .sync-tool__dot {
    position: absolute;
    top: 5px;
    right: 5px;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--color-status-warning);
  }

  /* Top left, away from the season tab on the button's right edge. */
  .clock-tool__dot {
    position: absolute;
    top: 5px;
    left: 5px;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--primary);
  }

  .sync-tool__slip {
    position: absolute;
    bottom: calc(100% + 8px);
    left: 50%;
    width: max-content;
    max-width: min(240px, 60vw);
    padding: 4px 9px;
    border: 1px solid color-mix(in srgb, var(--color-status-warning) 50%, transparent);
    background: var(--color-paper-raised);
    font-family: var(--font-annotation);
    font-size: var(--text-2xs);
    line-height: 1.3;
    box-shadow: var(--shadow-medium);
    pointer-events: none;
    transform: translateX(-50%) rotate(-1deg);
  }

  .floating-tool--filtered {
    color: var(--color-toolbar-filtered);
    background: color-mix(in srgb, var(--color-paper-raised) 86%, var(--color-toolbar-filtered));
  }

  .floating-tool:is(:hover, :focus-visible) :global(svg) {
    transform: rotate(-7deg);
  }

  @media (prefers-reduced-motion: reduce) {
    .floating-tool,
    .floating-tool :global(svg) {
      transition-duration: 0.01ms;
    }

    .floating-tool:is(:hover, :focus-visible),
    .floating-tool--active,
    .floating-tool:is(:hover, :focus-visible) :global(svg) {
      transform: none;
    }
  }
</style>
