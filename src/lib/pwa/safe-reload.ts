import { updateHolds } from "#lib/pwa/update-holds.js";
import type { UpdateHolds } from "#lib/pwa/update-holds.js";
import type { Stateful } from "#lib/utils/mutable.js";

/** Modal UI the player is in the middle of: dialogs, alert dialogs, & the app's panel overlays. */
const OPEN_DIALOG = 'dialog[open], [role="dialog"], [role="alertdialog"]';
/**
 * Markup that keeps a matching element from being shown. `inert` & `aria-hidden` don't count: a
 * modal marks the rest of the page that way, and a dialog under another one is still open.
 */
const NOT_SHOWN = '[hidden], [data-state="closed"]';

/** Input types that hold no typed text, so focusing one isn't an edit in progress. */
const NON_TEXT_INPUT_TYPES = new Set([
  "button",
  "checkbox",
  "color",
  "file",
  "hidden",
  "image",
  "radio",
  "range",
  "reset",
  "submit",
]);

/** How often a page waiting to reload re-checks for dialogs that have since closed. */
const SAFE_RELOAD_POLL_MS = 1000;

/** Whether `element` is a field the player may be typing into. */
const isEditing = (element: Element | null): boolean => {
  if (!element) {
    return false;
  }
  if (element instanceof HTMLElement && element.isContentEditable) {
    return true;
  }
  const tag = element.tagName;
  if (tag === "TEXTAREA" || tag === "SELECT") {
    return true;
  }
  if (tag !== "INPUT") {
    return false;
  }
  return !NON_TEXT_INPUT_TYPES.has((element.getAttribute("type") ?? "text").toLowerCase());
};

/** Whether `root` shows a dialog or panel the player has open. */
const hasOpenDialog = (root: Readonly<Pick<ParentNode, "querySelectorAll">>): boolean =>
  [...root.querySelectorAll(OPEN_DIALOG)].some((element) => element.closest(NOT_SHOWN) === null);

/**
 * Whether reloading now would interrupt the player: a task holds updates off, a dialog or panel is
 * open, or a text field has focus.
 */
const isPageBusy = (doc: Document, holds: Pick<UpdateHolds, "held"> = updateHolds): boolean =>
  holds.held || hasOpenDialog(doc) || isEditing(doc.activeElement);

/** How long a page waits to probe again after finding its own URL unreachable. */
const UNREACHABLE_RETRY_MS = 30_000;

/**
 * Whether reloading would load this page again: online, and its URL answers successfully. The
 * probe goes through the service worker, as the reload would, so a page only a cache holds still
 * counts while one no cache holds doesn't. A deploy mid-way (a 5xx) or a dropped connection keeps
 * the page as it is rather than swapping it for an error or the offline page.
 */
const pageIsReachable = async (): Promise<boolean> => {
  if (!navigator.onLine) {
    return false;
  }
  try {
    const response = await fetch(location.href, { cache: "no-store", credentials: "same-origin" });
    await response.body?.cancel();
    return response.ok;
  } catch {
    return false;
  }
};

interface SafeReloadOptions {
  readonly doc?: Document;
  readonly events?: Readonly<{ addEventListener: Window["addEventListener"] }>;
  readonly holds?: Stateful<UpdateHolds>;
  readonly isReachable?: () => Promise<boolean>;
  readonly now?: () => number;
  readonly pollMs?: number;
  readonly reload?: () => void;
}

interface SafeReload {
  /**
   * Re-checks a pending update after a client-side navigation. The destination must be reachable
   * before reloading it; otherwise the navigation stays client-side and the update stays pending.
   */
  readonly navigationCompleted: () => void;
  /** Whether a requested reload is still waiting for a safe moment. */
  readonly pending: boolean;
  /** An update is ready: reload now if the page isn't busy, or at its first safe moment. */
  readonly request: () => void;
  readonly stop: () => void;
}

interface ReloadProbe {
  /** Whether a probe may start: none is running, & the last failure was long enough ago. */
  readonly canRun: (retryNow: boolean) => boolean;
  /** Forgets the last failure, which says nothing about the destination of a navigation. */
  readonly navigated: () => void;
  /** Whether the page would load again, or `undefined` when it navigated during the probe. */
  readonly run: () => Promise<boolean | undefined>;
}

const createReloadProbe = (isReachable: () => Promise<boolean>, now: () => number): ReloadProbe => {
  let probing = false;
  let lastUnreachable = -Infinity;
  let navigation = 0;

  const probe = async (): Promise<boolean> => {
    probing = true;
    try {
      return await isReachable();
    } catch {
      return false;
    } finally {
      probing = false;
    }
  };

  return {
    canRun: (retryNow) => !probing && (retryNow || now() - lastUnreachable >= UNREACHABLE_RETRY_MS),
    navigated: () => {
      navigation += 1;
      lastUnreachable = -Infinity;
    },
    run: async () => {
      const probedNavigation = navigation;
      const probedUrl = location.href;
      const reachable = await probe();
      if (probedNavigation !== navigation || probedUrl !== location.href) {
        lastUnreachable = -Infinity;
        return;
      }
      if (!reachable) {
        lastUnreachable = now();
      }
      return reachable;
    },
  };
};

/** Runs `check` whenever the page may have become safe to reload. Returns a function that stops. */
const watchForSafeMoment = (
  { doc, events, holds, pollMs }: WatchTargets,
  check: (retryNow?: boolean) => void,
): (() => void) => {
  const watchers = new AbortController();
  const { signal } = watchers;
  const checkNow = (): void => {
    check();
  };
  const checkSoon = (): void => {
    afterTask(checkNow);
  };
  const stopHoldWatch = holds.onRelease(checkSoon);
  doc.addEventListener("focusout", checkSoon, { signal });
  doc.addEventListener("visibilitychange", checkNow, { signal });
  events.addEventListener(
    "online",
    () => {
      check(true);
    },
    { signal },
  );
  const poll = setInterval(checkNow, pollMs);
  return () => {
    watchers.abort();
    stopHoldWatch();
    clearInterval(poll);
  };
};

type WatchTargets = Required<Pick<SafeReloadOptions, "doc" | "events" | "holds" | "pollMs">>;

/** Defers a task, so focus has settled and a released hold's component has finished its work. */
const afterTask = (check: () => void): void => {
  setTimeout(check, 0);
};

const scheduleReload = (options: Required<SafeReloadOptions>): SafeReload => {
  let state: "idle" | "pending" | "stopped" = "idle";
  let stopWatching: (() => void) | undefined;
  const probe = createReloadProbe(options.isReachable, options.now);

  const stop = (): void => {
    state = "stopped";
    stopWatching?.();
  };

  const ready = (): boolean => state === "pending" && !isPageBusy(options.doc, options.holds);

  const attempt = async (retryNow = false): Promise<void> => {
    if (!ready() || !probe.canRun(retryNow)) {
      return;
    }
    const reachable = await probe.run();
    if (reachable === undefined) {
      afterTask(check);
      // The page may have become busy or stopped watching while the probe ran.
    } else if (reachable && ready()) {
      stop();
      options.reload();
    }
  };

  const check = (retryNow?: boolean): void => {
    void attempt(retryNow);
  };

  return {
    navigationCompleted: () => {
      probe.navigated();
      // Let the destination's focus & component effects settle before checking whether it is busy.
      afterTask(check);
    },
    get pending() {
      return state === "pending";
    },
    request: () => {
      if (state !== "idle") {
        return;
      }
      state = "pending";
      stopWatching = watchForSafeMoment(options, check);
      check();
    },
    stop,
  };
};

/**
 * Reloads the page onto a newer version at its own safe moment, never mid-task, and only when the
 * reload would load the page ({@link pageIsReachable}). Until then, it re-checks whenever a hold is
 * released, focus leaves a field, the page's visibility changes, the browser comes back online,
 * and every {@link SAFE_RELOAD_POLL_MS}, which catches dialogs closing. After an unreachable probe,
 * it waits {@link UNREACHABLE_RETRY_MS} before probing again, unless the browser comes online.
 */
const createSafeReload = (options: SafeReloadOptions = {}): SafeReload =>
  scheduleReload({
    doc: document,
    events: globalThis,
    holds: updateHolds,
    isReachable: pageIsReachable,
    now: Date.now,
    pollMs: SAFE_RELOAD_POLL_MS,
    reload: () => {
      location.reload();
    },
    ...options,
  });

export {
  createSafeReload,
  hasOpenDialog,
  isEditing,
  isPageBusy,
  pageIsReachable,
  SAFE_RELOAD_POLL_MS,
  UNREACHABLE_RETRY_MS,
};
export type { SafeReload };
