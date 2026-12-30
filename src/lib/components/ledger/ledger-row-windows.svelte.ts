import { tick, untrack } from "svelte";
import type { Attachment } from "svelte/attachments";
import { SvelteSet } from "svelte/reactivity";

import { SHELVES } from "#lib/engine/shelves.js";
import type { Shelf } from "#lib/engine/shelves.js";

import { REVEAL_ROWS, viewportWindow, windowAround } from "./ledger-row-window.js";
import type { RowWindow, ShelfMeasure } from "./ledger-row-window.js";

interface KeyedRow {
  readonly key: string;
}

interface SectionRows<Row extends KeyedRow> {
  /** Every row the filters allow, by shelf. */
  readonly groups: Readonly<Record<Shelf, readonly Row[]>>;
  readonly isSearching: boolean;
  /** The rows the search leaves, by shelf; the same as `groups` without a search. */
  readonly matches: Readonly<Record<Shelf, readonly Row[]>>;
}

interface PageButton {
  readonly button: HTMLElement;
  readonly key: string;
  readonly next: boolean;
  readonly shelf: Shelf;
}

type RowWindows = Partial<Record<Shelf, RowWindow>>;

const focusRow = (row: Element | null | undefined): void => {
  row?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
  row?.scrollIntoView({ behavior: "instant", block: "center" });
};

const focusedRowKey = (element: HTMLElement): string | undefined => {
  const active = document.activeElement;
  return active && element.contains(active)
    ? active.closest<HTMLElement>("[data-ledger-key]")?.dataset.ledgerKey
    : undefined;
};

/** Where a shelf's rows & spacers sit now, or `undefined` before its styles apply. */
const measureShelf = (element: HTMLElement): ShelfMeasure | undefined => {
  const leading = element.querySelector("[data-rows-before]")?.getBoundingClientRect();
  const trailing = element.querySelector("[data-rows-after]")?.getBoundingClientRect();
  const rowHeight = Number(getComputedStyle(element).getPropertyValue("--ledger-row-pixels"));
  return leading && trailing && rowHeight > 0
    ? {
        renderedBottom: trailing.top,
        renderedTop: leading.bottom,
        rowHeight,
        top: leading.top,
        viewportHeight: globalThis.innerHeight,
      }
    : undefined;
};

/** Runs `measure` as the element moves near the screen, & `leave` once it's far away. */
const watchNearby = (
  element: HTMLElement,
  { leave, measure }: { readonly leave: () => void; readonly measure: () => void },
): (() => void) => {
  let listeners: AbortController | undefined;
  let frame: number | undefined;
  const schedule = (): void => {
    frame ??= requestAnimationFrame(() => {
      frame = undefined;
      if (listeners) {
        measure();
      }
    });
  };
  const resize = new ResizeObserver(schedule);
  const enter = (): void => {
    if (!listeners) {
      listeners = new AbortController();
      const { signal } = listeners;
      globalThis.addEventListener("scroll", schedule, { passive: true, signal });
      globalThis.addEventListener("resize", schedule, { signal });
      resize.observe(element);
    }
    schedule();
  };
  const exit = (): void => {
    listeners?.abort();
    listeners = undefined;
    resize.disconnect();
  };
  const observer = new IntersectionObserver(
    ([entry]) => {
      if (entry.isIntersecting) {
        enter();
      } else {
        exit();
        leave();
      }
    },
    { rootMargin: "100% 0px" },
  );
  observer.observe(element);
  return () => {
    observer.disconnect();
    exit();
    if (frame !== undefined) {
      cancelAnimationFrame(frame);
    }
  };
};

/** The rows each shelf mounts: those near the screen, the focused one, & those a search hides. */
class LedgerRowWindows<Row extends KeyedRow> {
  /** The paging button in focus, which stays mounted & keeps the row it leads to. */
  focusedPage = $state<PageButton>();
  /** A focused row the window has scrolled past stays mounted, so focus never falls to the body. */
  readonly #focusedRows = $state<Partial<Record<Shelf, string>>>({});
  /** A bounded set of reading rows stays mounted while a search temporarily hides them. */
  readonly #reading = $state<RowWindows>({});
  readonly #rows: SectionRows<Row>;
  readonly #searching = $state<RowWindows>({});

  constructor(rows: SectionRows<Row>) {
    this.#rows = rows;
  }

  get #active(): RowWindows {
    return this.#rows.isSearching ? this.#searching : this.#reading;
  }

  clearSearch(): void {
    for (const shelf of SHELVES) {
      this.#searching[shelf] = undefined;
    }
  }

  /** Mounts the rows around a paging button's target & moves focus to it. */
  async focusPage(trigger: HTMLElement, shelf: Shelf, boundaryIndex: number): Promise<void> {
    const keys = this.#rows.matches[shelf].map(({ key }) => key);
    const page = this.focusedPage;
    const remembered = page?.button === trigger ? keys.indexOf(page.key) : -1;
    const rowIndex = remembered === -1 ? boundaryIndex : remembered;
    if (rowIndex < 0 || rowIndex >= keys.length) {
      return;
    }
    const list = trigger.closest(".row-window");
    this.#active[shelf] = windowAround(rowIndex, keys.length);
    await tick();
    focusRow(list?.querySelector(`[data-ledger-key="${CSS.escape(keys[rowIndex])}"]`));
  }

  mounted(shelf: Shelf, onScreen: readonly Row[]): readonly Row[] {
    const kept = this.#rows.isSearching ? this.#reading[shelf] : undefined;
    const focused = this.#focusedRows[shelf];
    const keys: ReadonlySet<string> = new SvelteSet(onScreen.map(({ key }) => key));
    if (!kept && (focused === undefined || keys.has(focused))) {
      return onScreen;
    }
    return this.#rows.groups[shelf].filter(
      (entry, rowIndex) =>
        (kept !== undefined && rowIndex >= kept.start && rowIndex < kept.end) ||
        keys.has(entry.key) ||
        entry.key === focused,
    );
  }

  /** Focus can scroll a paging button into view and move the window before activation. */
  rememberPage(shelf: Shelf, next: boolean): Attachment<HTMLButtonElement> {
    return (button) => {
      const remember = (): void => {
        const { end, start } = this.window(shelf);
        const entries = this.#rows.matches[shelf];
        const entry = next ? entries.at(end) : entries.slice(0, start).at(-1);
        if (entry) {
          this.focusedPage = { button, key: entry.key, next, shelf };
        }
      };
      const forget = (): void => {
        if (this.focusedPage?.button === button) {
          this.focusedPage = undefined;
        }
      };
      button.addEventListener("focus", remember);
      button.addEventListener("blur", forget);
      return () => {
        button.removeEventListener("focus", remember);
        button.removeEventListener("blur", forget);
        forget();
      };
    };
  }

  /** Mounts the window containing a row, & returns the shelf that holds it. */
  reveal(key: string): Shelf | undefined {
    const shelf = SHELVES.find((name) => this.#rows.groups[name].some((row) => row.key === key));
    if (shelf !== undefined) {
      const entries = this.#rows.groups[shelf];
      const rowIndex = entries.findIndex((entry) => entry.key === key);
      const window = this.#reading[shelf];
      if (!window || rowIndex < window.start || rowIndex >= window.end) {
        this.#reading[shelf] = windowAround(rowIndex, entries.length);
      }
    }
    return shelf;
  }

  /** Has a screenful ready for a shelf the reader just opened, before layout. */
  seed(shelf: Shelf): void {
    this.#active[shelf] ??= { end: REVEAL_ROWS, start: 0 };
  }

  /** Watches the entire shelf, so a jump can mount rows in the middle of either spacer. */
  watch(shelf: Shelf, count: number, query: string): Attachment<HTMLElement> {
    return (element) => {
      const windows = query ? this.#searching : this.#reading;
      return watchNearby(element, {
        leave: () => {
          if (!element.contains(document.activeElement)) {
            windows[shelf] = undefined;
          }
        },
        measure: () => {
          const measured = measureShelf(element);
          if (!measured) {
            return;
          }
          const current = untrack(() => this.window(shelf));
          const next = viewportWindow(count, current, measured);
          if (!next && element.contains(document.activeElement)) {
            return;
          }
          this.#focusedRows[shelf] = focusedRowKey(element);
          if (windows[shelf]?.start !== next?.start || windows[shelf]?.end !== next?.end) {
            windows[shelf] = next;
          }
        },
      });
    };
  }

  window(shelf: Shelf): RowWindow {
    const window = this.#active[shelf];
    const count = this.#rows.matches[shelf].length;
    return { end: Math.min(window?.end ?? 0, count), start: Math.min(window?.start ?? 0, count) };
  }
}

export { LedgerRowWindows };
