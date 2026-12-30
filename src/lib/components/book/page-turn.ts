import { prefersReducedMotion } from "svelte/motion";

import { createDeferred } from "#lib/utils/deferred.js";

/** The part of an `onNavigate` event a turn reads. */
interface Navigation {
  readonly complete: Promise<void>;
  readonly from: { readonly url: URL } | null;
  readonly to: { readonly url: URL } | null;
}

/** On `<html>` while a page turns, so the turn's view-transition styles touch no other transition. */
const TURNING_CLASS = "book-turning";
const SETTLE_MS = 220;
/** How far the old page slides, as a share of its width (104%), so it clears the desk’s edge. */
const EXIT_SHARE = 1.04;

interface PageShift {
  readonly pageWidth: number | undefined;
  readonly shift: number;
}

let latestTurn = 0;
/** Set from a turn's start until its navigation may update the page. */
let pendingStart: Promise<void> | undefined;

/**
 * Turns the page for a client-side navigation: the old page slides off the desk while the next one
 * comes in under it, ending in a settle of at most 2px, so the desk is never bare (round four of
 * #477). The tools move with the page at book widths. The cover, wire, rail, & phone toolbar
 * swap in place.
 *
 * Returns the promise `onNavigate` waits on before it updates the DOM, or nothing for a plain cut: a
 * full load, reduced motion, a browser without view transitions, or a query or hash change on the
 * same page.
 *
 * A plain cut still waits for a turn that is starting. SvelteKit doesn't check for a newer navigation
 * after this hook, so a quick Back & Forward would otherwise show the page Forward just left.
 */
const turnPage = (navigation: Navigation): Promise<void> | undefined => {
  if (
    prefersReducedMotion.current ||
    typeof document.startViewTransition !== "function" ||
    navigation.from?.url.pathname === navigation.to?.url.pathname
  ) {
    return pendingStart;
  }
  const start = startTurn(navigation);
  pendingStart = start;
  void clearPendingStart(start);
  return start;
};

const startTurn = async ({ complete }: Navigation): Promise<void> => {
  const root = document.documentElement;
  const turn = ++latestTurn;
  const scrollBefore = globalThis.scrollY;
  let shift = 0;
  root.classList.add(TURNING_CLASS);

  const { promise, resolve } = createDeferred<void>();
  const transition = document.startViewTransition(async () => {
    resolve(undefined);
    await complete;
    // The document scrolls, so the new page can land at another scroll position (Back restores
    // one). The old page's snapshot moves with it; the shift puts it back where it was on screen.
    shift = globalThis.scrollY - scrollBefore;
  });
  void animateWhenReady(transition, root, () => shift);
  void finishTurn(transition, root, turn);
  await promise;
};

const clearPendingStart = async (start: Promise<void>): Promise<void> => {
  await start;
  if (pendingStart === start) {
    pendingStart = undefined;
  }
};

const animateWhenReady = async (
  transition: ViewTransition,
  root: HTMLElement,
  shift: () => number,
): Promise<void> => {
  try {
    await transition.ready;
  } catch {
    // A turn skipped by a newer one, or by a failed navigation, has no snapshots to animate.
    return;
  }
  animateTurn(root, shift());
};

const finishTurn = async (
  transition: ViewTransition,
  root: HTMLElement,
  turn: number,
): Promise<void> => {
  // A navigation that fails or is replaced reports itself; the turn only needs its styles gone.
  await Promise.allSettled([transition.updateCallbackDone, transition.finished]);
  // A newer turn has started, and its styles must outlast this one.
  if (turn === latestTurn) {
    root.classList.remove(TURNING_CLASS);
  }
};

const animateTurn = (root: HTMLElement, shift: number): void => {
  const page = document.querySelector(".book__page");
  const bookWidth = globalThis.matchMedia("(min-width: 48rem) and (min-height: 34rem)").matches;
  const paintedParts = bookWidth && page ? ["book-page", "book-toolbar"] : ["book-page"];
  const pageWidth = page?.getBoundingClientRect().width;
  for (const part of paintedParts) {
    animatePart(root, part, { pageWidth, shift });
  }
};

const animatePart = (root: HTMLElement, part: string, { pageWidth, shift }: PageShift): void => {
  const exit = pageWidth === undefined ? "-104%" : `${-EXIT_SHARE * pageWidth}px`;
  const rise = part === "book-page" ? shift : 0;
  root.animate(
    [
      { transform: `translateY(${rise}px)` },
      { transform: `translate(${exit}, ${rise}px) rotate(-0.6deg)` },
    ],
    {
      duration: 180,
      easing: "cubic-bezier(0.55, 0, 0.75, 0.3)",
      fill: "both",
      pseudoElement: `::view-transition-old(${part})`,
    },
  );
  root.animate(
    [
      { transform: "translateX(32px)" },
      { offset: 0.72, transform: "translateX(-2px)" },
      { transform: "none" },
    ],
    {
      duration: SETTLE_MS,
      easing: "cubic-bezier(0.45, 0.05, 0.25, 1)",
      fill: "both",
      pseudoElement: `::view-transition-new(${part})`,
    },
  );
};

export { TURNING_CLASS, turnPage };
