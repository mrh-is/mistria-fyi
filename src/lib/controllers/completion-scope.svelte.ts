import { getContext, setContext, untrack } from "svelte";
import { SvelteMap, SvelteSet } from "svelte/reactivity";

import { userState } from "#lib/stores/user-state.svelte.js";
import { captureFocusFallback } from "#lib/utils/focus-fallback.js";
import { ROW_LEAVE_MS } from "#lib/utils/row-timing.js";

interface CompletionScope {
  readonly completed: boolean;
  readonly sections: SvelteMap<symbol, boolean>;
}

const COMPLETION_SCOPE = Symbol("completion-scope");
const SHARED_REVEALS = Symbol("shared-reveals");

/** Everything partitions whole sections, using the same completion their headers display. */
const createCompletionScope = (
  completed: boolean,
): {
  hasContent: (fallback: boolean) => boolean;
} => {
  const scope: CompletionScope = { completed, sections: new SvelteMap() };
  setContext(COMPLETION_SCOPE, scope);
  return {
    hasContent: (fallback) =>
      scope.sections.size === 0 ? fallback : [...scope.sections.values()].some(Boolean),
  };
};

/**
 * Everything renders each category twice, so revealing a masked section has to reach both copies.
 * Otherwise a revealed section that's finished would hide in one copy & stay masked in the other.
 */
const createSharedReveals = (): void => {
  setContext(SHARED_REVEALS, new SvelteSet<string>());
};

const getSharedReveals = (): SvelteSet<string> | undefined =>
  getContext<SvelteSet<string> | undefined>(SHARED_REVEALS);

const getCompletionScope = (): CompletionScope | undefined =>
  getContext<CompletionScope | undefined>(COMPLETION_SCOPE);

/**
 * Whether the section counts as complete. It settles once a completed row has had time to leave, so
 * a section changes lists only then.
 */
const settleCompletion = (complete: () => boolean, enabled: boolean): (() => boolean) => {
  let settledComplete = $state(untrack(complete));
  let lastProgress = untrack(() => userState.state.progress);
  $effect((): (() => void) | undefined => {
    if (!enabled) {
      return undefined;
    }
    const next = complete();
    const { progress } = userState.state;
    // Loaded or restored progress replaces the whole object. Nobody toggled anything, so nothing waits.
    if (progress !== lastProgress) {
      lastProgress = progress;
      settledComplete = next;
    } else if (next !== untrack(() => settledComplete)) {
      return settleLater(() => {
        settledComplete = next;
      });
    }
    return undefined;
  });
  return () => settledComplete;
};

/** Runs `settle` after a row has had time to leave. Returns a function that cancels it. */
const settleLater = (settle: () => void): (() => void) => {
  const timer = setTimeout(settle, ROW_LEAVE_MS);
  return () => {
    clearTimeout(timer);
  };
};

/** Moves focus out of a section that hides, to a trigger that's still on the page. */
const keepFocusOnPage = (visible: () => boolean): void => {
  let wasVisible = untrack(visible);
  let restoreFocus: (() => Promise<void>) | undefined;
  $effect.pre(() => {
    if (wasVisible && !visible()) {
      restoreFocus = captureFocusFallback();
    }
    wasVisible = visible();
  });
  $effect(() => {
    // Focus moves only after the row hides; reading `visible` also reruns this after each change.
    if (visible()) {
      return;
    }
    const restore = restoreFocus;
    restoreFocus = undefined;
    if (restore) {
      void restore();
    }
  });
};

/**
 * Registers even while a category is collapsed, so progress edits can reveal or remove it. Both of a
 * section's copies wait the same time to change lists, so it never shows in both.
 */
const registerCompletionSection = (
  complete: () => boolean,
  enabled: () => boolean = () => true,
): { readonly visible: boolean } => {
  const scope = getCompletionScope();
  const key = Symbol("section");
  const settledComplete = settleCompletion(complete, scope !== undefined);
  const visible = $derived(!scope || !enabled() || scope.completed === settledComplete());
  keepFocusOnPage(() => visible);
  $effect(() => {
    if (!scope || !enabled()) {
      return;
    }
    const matches = visible;
    untrack(() => scope.sections.set(key, matches));
    return () => {
      scope.sections.delete(key);
    };
  });
  return {
    get visible() {
      return visible;
    },
  };
};

export {
  createCompletionScope,
  createSharedReveals,
  getCompletionScope,
  getSharedReveals,
  registerCompletionSection,
};
