import { SvelteSet } from "svelte/reactivity";

import { ROW_LEAVE_MS } from "#lib/utils/row-timing.js";

export interface LeavingSet<Value> {
  readonly has: (id: Value) => boolean;
  /** Reactive view of the ids still lingering, for availability checks. */
  readonly ids: ReadonlySet<Value>;
  /** Keep `id` alive while its row plays the leave animation, then drop it. */
  readonly markLeaving: (id: Value) => void;
}

/** Tracks rows that just completed so they stay rendered for the leave animation. */
export const createLeavingSet = <Value>(durationMs: number = ROW_LEAVE_MS): LeavingSet<Value> => {
  const ids = new SvelteSet<Value>();
  // oxlint-disable-next-line svelte/prefer-svelte-reactivity -- Timer handles are resource bookkeeping, not rendered state.
  const timers = new Map<Value, ReturnType<typeof setTimeout>>();
  $effect(() => () => {
    for (const timer of timers.values()) {
      clearTimeout(timer);
    }
    timers.clear();
  });
  return {
    has: (id) => ids.has(id),
    ids,
    markLeaving(id): void {
      clearTimeout(timers.get(id));
      ids.add(id);
      timers.set(
        id,
        setTimeout(() => {
          timers.delete(id);
          ids.delete(id);
        }, durationMs),
      );
    },
  };
};
