import { onMount, untrack } from "svelte";

import { userState } from "#lib/stores/user-state.svelte.js";
import type { LocaleCode } from "#lib/types/locale.js";

const inputVersion = () => {
  const { day, season, weather } = userState.state.worldState;
  return JSON.stringify([day, season, weather, userState.state.lastImport, userState.syncReceipt]);
};

/** Runs `start` once mounting finishes, unless the component has left by then. */
const afterMount = (start: () => void): (() => void) => {
  let mounted = true;
  queueMicrotask(() => {
    if (mounted) {
      start();
    }
  });
  return () => {
    mounted = false;
  };
};

interface LedgerSnapshot<Section> {
  readonly needsRefresh: boolean;
  readonly ready: boolean;
  refresh: () => void;
  readonly value: readonly Section[];
}

/** Capture after hydration, on language changes, and on explicit refresh. */
export const createLedgerSnapshot = <Section>(
  readLocale: () => LocaleCode,
  build: () => readonly Section[],
): LedgerSnapshot<Section> => {
  let snapshot = $state.raw<readonly Section[]>([]);
  let version = $state("");
  // The store preserves this object across check-offs and replaces it for a new progress base.
  let progressBase = $state.raw(untrack(() => userState.state.progress));
  let capturedLocale = untrack(readLocale);
  let ready = $state(false);

  const refresh = (): void => {
    snapshot = build();
    version = inputVersion();
    progressBase = userState.state.progress;
    capturedLocale = readLocale();
  };

  $effect(() => {
    const locale = readLocale();
    if (ready && locale !== capturedLocale) {
      untrack(refresh);
    }
  });

  onMount(() =>
    afterMount(() => {
      refresh();
      ready = true;
    }),
  );

  return {
    get needsRefresh(): boolean {
      return ready && (version !== inputVersion() || progressBase !== userState.state.progress);
    },
    get ready(): boolean {
      return ready;
    },
    refresh,
    get value(): readonly Section[] {
      return snapshot;
    },
  };
};
