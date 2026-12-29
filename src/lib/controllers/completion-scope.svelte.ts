import { getContext, setContext, untrack } from "svelte";
import { SvelteMap, SvelteSet } from "svelte/reactivity";

import { userState } from "#lib/stores/user-state.svelte.js";
import { captureFocusFallback } from "#lib/utils/focus-fallback.js";
import { ROW_LEAVE_MS } from "#lib/utils/row-timing.js";

interface CompletionScope {
  completed: boolean;
  sections: SvelteMap<symbol, boolean>;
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
 * Registers even while a category is collapsed, so progress edits can reveal or remove it. A section
 * changes lists once a completed row has had time to leave. Both copies wait the same time, so it
 * never shows in both lists, and focus inside it moves to a trigger that's still on the page.
 */
const registerCompletionSection = (
  complete: () => boolean,
  enabled: () => boolean = () => true,
): { readonly visible: boolean } => {
  const scope = getCompletionScope();
  const key = Symbol("section");
  let settledComplete = $state(untrack(complete));
  let lastProgress = untrack(() => userState.state.progress);
  const visible = $derived(!scope || !enabled() || scope.completed === settledComplete);
  let wasVisible = untrack(() => visible);
  let restoreFocus: (() => Promise<void>) | undefined;
  $effect(() => {
    if (!scope) {
      return;
    }
    const next = complete();
    const { progress } = userState.state;
    // Loaded or restored progress replaces the whole object. Nobody toggled anything, so nothing waits.
    if (progress !== lastProgress) {
      lastProgress = progress;
      settledComplete = next;
      return;
    }
    if (next === untrack(() => settledComplete)) {
      return;
    }
    const timer = setTimeout(() => {
      settledComplete = next;
    }, ROW_LEAVE_MS);
    return () => {
      clearTimeout(timer);
    };
  });
  $effect.pre(() => {
    if (wasVisible && !visible) {
      restoreFocus = captureFocusFallback();
    }
    wasVisible = visible;
  });
  $effect(() => {
    // Focus moves only after the row hides; reading `visible` also reruns this after each change.
    if (visible) {
      return;
    }
    const restore = restoreFocus;
    restoreFocus = undefined;
    if (restore) {
      void restore();
    }
  });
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
