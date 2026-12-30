import { beforeNavigate, snapshot } from "$app/navigation";
import { onMount, untrack } from "svelte";

import { toolbarState } from "#lib/stores/toolbar-state.svelte.js";
import type { Mutable } from "#lib/utils/mutable.js";

import { cancelOnReaderScroll, ledgerJump } from "./ledger-scroll/reader-scroll.js";
import { ledgerContent, readPosition } from "./ledger-scroll/reading-position.js";
import type { ReadingPosition } from "./ledger-scroll/reading-position.js";
import { restorePosition } from "./ledger-scroll/restore-position.js";

/** Where the reader was before a search replaced the page. */
interface SearchMemory {
  readonly position: ReadingPosition | undefined;
}

interface Restorer {
  readonly active: () => boolean;
  readonly cancel: () => void;
  readonly returnTo: (position: ReadingPosition | undefined) => void;
}

const isSearchInput = (target: EventTarget | null): target is HTMLInputElement =>
  target instanceof HTMLInputElement && target.closest("[data-toolbar-search]") !== null;

/** Restores one reading position at a time; a newer one, or the reader, cancels the last. */
const createRestorer = (): Restorer => {
  let pending: AbortController | undefined;

  const restore = async (position: ReadingPosition, controller: AbortController): Promise<void> => {
    try {
      await restorePosition(position, controller.signal);
    } finally {
      if (pending === controller) {
        pending = undefined;
      }
    }
  };

  const cancel = (): void => pending?.abort();
  return {
    active: () => pending !== undefined && !pending.signal.aborted,
    cancel,
    returnTo(position) {
      cancel();
      if (position) {
        pending = new AbortController();
        void restore(position, pending);
      }
    },
  };
};

/** Keeps the position a navigation leaves from until it completes, for the router's snapshot. */
const rememberDeparture = (
  read: () => ReadingPosition | undefined,
): (() => ReadingPosition | undefined) => {
  let departure: { readonly position: ReadingPosition | undefined } | undefined;

  const clearAfter = async (complete: Promise<void>, captured: typeof departure): Promise<void> => {
    try {
      await complete;
    } catch {
      // A canceled navigation never consumes its reading position.
    } finally {
      if (departure === captured) {
        departure = undefined;
      }
    }
  };

  beforeNavigate(({ complete, from, to }) => {
    if (from?.url.pathname !== to?.url.pathname) {
      departure = { position: read() };
      void clearAfter(complete, departure);
    }
  });
  return () => departure?.position;
};

/** The toolbar handles Escape itself. Recover focus only if clearing left it on the body. */
const recoverSearchFocus = (input: HTMLInputElement, signal: AbortSignal): void => {
  requestAnimationFrame(() => {
    if (!signal.aborted && input.isConnected && document.activeElement === document.body) {
      input.focus({ preventScroll: true });
    }
  });
};

/** Keep the reading position from the first keystroke, before the debounced search applies. */
const watchSearchInput = (search: Mutable<SearchMemory>, signal: AbortSignal): void => {
  const options = { capture: true, signal };
  globalThis.addEventListener(
    "input",
    ({ target }) => {
      if (!toolbarState.searchQuery && isSearchInput(target)) {
        search.position = target.value.trim() ? (search.position ?? readPosition()) : undefined;
      }
    },
    options,
  );
  globalThis.addEventListener(
    "keydown",
    ({ key, target }) => {
      if (key !== "Escape" || !isSearchInput(target)) {
        return;
      }
      if (!toolbarState.searchQuery) {
        search.position = undefined;
      }
      // This runs before the toolbar's handler, which blurs an empty field so the reader can leave.
      if (target.value) {
        recoverSearchFocus(target, signal);
      }
    },
    options,
  );
};

/** A search shows its matches from the top of the ledger. */
const scrollToLedgerTop = (): void => {
  const layout = ledgerContent()?.closest("[data-ledger-layout]");
  if (!layout) {
    return;
  }
  const stickyTop = Number(
    getComputedStyle(layout).getPropertyValue("--ledger-sticky-top").replace("px", ""),
  );
  const top = layout.getBoundingClientRect().top + globalThis.scrollY - stickyTop;
  if (globalThis.scrollY > top) {
    globalThis.scrollTo({ behavior: "instant", top: Math.max(0, top) });
  }
};

const followSearch = (search: Mutable<SearchMemory>, { cancel, returnTo }: Restorer): void => {
  let lastQuery = untrack(() => toolbarState.searchQuery);
  $effect.pre(() => {
    if (toolbarState.searchQuery && !lastQuery) {
      search.position ??= readPosition();
    }
  });
  $effect(() => {
    const query = toolbarState.searchQuery;
    if (query === lastQuery) {
      return;
    }
    lastQuery = query;
    if (query) {
      cancel();
      scrollToLedgerTop();
    } else {
      returnTo(search.position);
      search.position = undefined;
    }
  });
};

/** Share the same row anchor between search and the router's per-history-entry snapshots. */
export const useLedgerScroll = (id: string): (() => boolean) => {
  const search: Mutable<SearchMemory> = { position: undefined };
  const restorer = createRestorer();
  const readingPosition = (): ReadingPosition | undefined =>
    (toolbarState.searchQuery ? search.position : undefined) ?? readPosition();
  const departurePosition = rememberDeparture(readingPosition);

  onMount(() => {
    const stop = cancelOnReaderScroll(restorer.cancel);
    const listeners = new AbortController();
    const { signal } = listeners;
    globalThis.addEventListener(
      "click",
      (event) => {
        if (ledgerJump(event)) {
          restorer.cancel();
        }
      },
      { capture: true, signal },
    );
    watchSearchInput(search, signal);
    return () => {
      listeners.abort();
      stop();
      restorer.cancel();
    };
  });

  snapshot({
    capture: () => departurePosition() ?? readingPosition(),
    id,
    reset: restorer.cancel,
    restore: restorer.returnTo,
  });
  followSearch(search, restorer);
  return restorer.active;
};
