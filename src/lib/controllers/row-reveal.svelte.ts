import { flushSync, untrack } from "svelte";

/**
 * Rows that the lists mounted or grown in one update render at once, shared between them.
 * Enough to fill a phone screen, so opening a section shows rows at once; a forced-open page of
 * sections (a search) spends it on the first sections & reveals the rest over frames.
 */
const INITIAL_ROW_BUDGET = 30;

/** Rows a list reveals per step; a frame checks its time budget between steps. */
const REVEAL_STEP = 6;

/** Rows that may reappear without waiting for a frame, such as an undone completion. */
const RESTORE_SLACK = 30;

/** Script time per animation frame spent revealing rows, leaving room for layout & paint. */
const FRAME_BUDGET_MS = 8;

/** Assumed height of a row before any list has measured one. */
const FALLBACK_ROW_HEIGHT_PX = 48;

interface RowReveal {
  /** How many of the list's rows to render now. */
  readonly count: number;
  /** Estimate the reserved height from the rendered rows, applying it next frame. */
  measure: (renderedHeight: number) => void;
  /** Height to reserve for the rows not yet rendered, so the page does not grow as they arrive. */
  readonly reservedHeight: number;
}

interface PendingList {
  /** Reveal one more step; returns whether rows remain. */
  step: () => boolean;
}

// Lists waiting for rows. Each step goes to the list at the front, which then moves to the back,
// so every waiting list fills at the same pace: one opened later (or widened by a search) doesn't
// wait for a long list ahead of it to finish.
// oxlint-disable-next-line svelte/prefer-svelte-reactivity -- Scheduler bookkeeping, not rendered state.
const pending = new Set<PendingList>();
let frame: number | undefined;
let initialBudget = INITIAL_ROW_BUDGET;
let budgetResetQueued = false;
let lastRowHeight = FALLBACK_ROW_HEIGHT_PX;

/** Restores the page-wide scheduler defaults after the test runner unmounts its lists. */
const resetRowReveal = (): void => {
  if (frame !== undefined) {
    cancelAnimationFrame(frame);
  }
  pending.clear();
  frame = undefined;
  initialBudget = INITIAL_ROW_BUDGET;
  budgetResetQueued = false;
  lastRowHeight = FALLBACK_ROW_HEIGHT_PX;
};

const claimInitialRows = (total: number): number => {
  // The server has no frames to reveal rows in, so it renders every row (for crawlers & no-JS
  // readers). Hydration doesn't keep them all: a hydrating list claims from this budget like any
  // other, so Svelte drops the server rows past it & reveals them again over frames. Only short
  // lists prerender open today; a long one that does would briefly show reserved space instead.
  if (typeof document === "undefined") {
    return total;
  }
  // One update mounts all its lists in a single synchronous flush, so they share the budget.
  if (!budgetResetQueued) {
    budgetResetQueued = true;
    queueMicrotask(() => {
      budgetResetQueued = false;
      initialBudget = INITIAL_ROW_BUDGET;
    });
  }
  const claimed = Math.min(total, initialBudget);

  initialBudget -= claimed;
  return claimed;
};

const runFrame = (): void => {
  frame = undefined;
  const deadline = performance.now() + FRAME_BUDGET_MS;
  // Every frame makes progress, then continues while it has time left.
  do {
    const next = pending.values().next();
    if (next.done === true) {
      break;
    }
    pending.delete(next.value);
    if (next.value.step()) {
      pending.add(next.value);
    }
    flushSync();
  } while (performance.now() < deadline);
  // A step that mounted or grew another list may have queued the next frame already.
  if (pending.size > 0) {
    frame ??= requestAnimationFrame(runFrame);
  }
};

const enqueue = (list: PendingList): void => {
  pending.add(list);
  frame ??= requestAnimationFrame(runFrame);
};

const dequeue = (list: PendingList): void => {
  pending.delete(list);
  if (pending.size === 0 && frame !== undefined) {
    cancelAnimationFrame(frame);
    frame = undefined;
  }
};

/**
 * Renders a long list's rows progressively: an initial screenful at once, then the rest over
 * animation frames within a shared time budget, without the player doing anything. Every row ends
 * up rendered, so find-in-page keeps working. Call during component initialisation. An optional
 * identity starts a fresh reveal when the displayed collection changes, even at the same length.
 */
const createRowReveal = (
  getTotal: () => number,
  getIdentity: () => unknown = () => {},
): RowReveal => {
  let identity = untrack(getIdentity);
  let revealed = $state(claimInitialRows(untrack(getTotal)));
  let rowHeight = $state<number | undefined>(undefined);
  const count = $derived(Math.min(getTotal(), revealed));
  let measurementFrame: number | undefined;
  let measuredRowHeight: number | undefined;

  const list: PendingList = {
    step() {
      const total = untrack(getTotal);
      revealed = Math.min(total, revealed + REVEAL_STEP);
      return revealed < total;
    },
  };

  // Before the list renders, so a change in its length is settled in the same update.
  $effect.pre(() => {
    const total = getTotal();
    const nextIdentity = getIdentity();
    untrack(() => {
      if (!Object.is(identity, nextIdentity)) {
        identity = nextIdentity;
        revealed = claimInitialRows(total);
      }
      // A narrowed list keeps some headroom, so a row coming back (an undo) renders in place; a
      // list that grows past it renders what the shared budget allows now & the rest over frames.
      if (revealed > total + RESTORE_SLACK) {
        revealed = total + RESTORE_SLACK;
      }
      if (revealed < total) {
        revealed += claimInitialRows(total - revealed);
      }
      if (revealed < total) {
        enqueue(list);
      } else {
        dequeue(list);
      }
    });
  });

  $effect(() => () => {
    dequeue(list);
    if (measurementFrame !== undefined) {
      cancelAnimationFrame(measurementFrame);
    }
  });

  return {
    get count() {
      return count;
    },
    measure(renderedHeight) {
      // Untracked: a caller's effect re-runs on a new height, which already includes every rendered
      // row. Re-running when only the count grows (rows added within a frame, before the next
      // measurement) would divide the old height by the new count & shrink the reserved space.
      const rendered = untrack(() => count);
      if (rendered === 0 || renderedHeight <= 0) {
        return;
      }
      measuredRowHeight = renderedHeight / rendered;
      // The reservation is inside the observed list. Writing it during ResizeObserver delivery
      // resizes that list again in the same cycle. Capture the estimate now (before more rows
      // render), but commit it next frame; multiple measurements keep only the newest estimate.
      measurementFrame ??= requestAnimationFrame(() => {
        measurementFrame = undefined;
        rowHeight = measuredRowHeight;
        if (rowHeight !== undefined) {
          lastRowHeight = rowHeight;
        }
      });
    },
    get reservedHeight() {
      return Math.max(0, getTotal() - count) * (rowHeight ?? lastRowHeight);
    },
  };
};

export { createRowReveal, INITIAL_ROW_BUDGET, resetRowReveal, RESTORE_SLACK };
export type { RowReveal };
