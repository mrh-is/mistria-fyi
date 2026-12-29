import type { Stateful } from "#lib/utils/mutable.js";

import type {
  LiveProgress,
  PersistenceStatus,
  ProgressRepository,
  ProgressRepositoryEnvironment,
} from "./progress-repository/contract.js";
import { PersistenceState } from "./progress-repository/persistence-state.js";
import { ProgressWrites } from "./progress-repository/progress-writes.js";
import { StoredPreferences } from "./progress-repository/stored-preferences.js";
import { StoredProgress } from "./progress-repository/stored-progress.js";
import { PREFERENCES_STORAGE_KEY, PROGRESS_STORAGE_KEY } from "./storage-keys.js";

interface RepositoryParts {
  readonly preferences: Stateful<StoredPreferences>;
  readonly store: Stateful<StoredProgress>;
  readonly writes: Stateful<ProgressWrites>;
}

/** Listens for the page's lifecycle & other tabs' writes. Returns a function that stops it. */
const listenToWindow = (
  { events, ownsStorage }: ProgressRepositoryEnvironment,
  { preferences, store, writes }: RepositoryParts,
): (() => void) => {
  const flush = (): void => {
    writes.flush();
  };
  const resync = (): void => {
    store.resync();
    preferences.resync();
  };
  // A page restored from the back/forward cache missed any storage events fired while frozen.
  const onPageShow = (event: PageTransitionEvent): void => {
    if (event.persisted) {
      resync();
    }
  };
  const onStorage = (event: StorageEvent): void => {
    if (event.storageArea && !ownsStorage(event.storageArea)) {
      return;
    }
    // A null key means another tab called `localStorage.clear()`.
    if (event.key === null) {
      resync();
    } else if (event.key === PROGRESS_STORAGE_KEY) {
      store.apply(event.newValue);
    } else if (event.key === PREFERENCES_STORAGE_KEY) {
      preferences.refresh();
    }
  };
  events?.addEventListener?.("pagehide", flush);
  events?.addEventListener?.("pageshow", onPageShow);
  events?.addEventListener?.("storage", onStorage);
  return () => {
    events?.removeEventListener?.("pagehide", flush);
    events?.removeEventListener?.("pageshow", onPageShow);
    events?.removeEventListener?.("storage", onStorage);
  };
};

/** Hydrates from storage. Progress is read first, but preferences are applied first. */
const loadStored = (
  environment: ProgressRepositoryEnvironment,
  preferences: Stateful<StoredPreferences>,
  store: Stateful<StoredProgress>,
): void => {
  const storedProgress = environment.read(PROGRESS_STORAGE_KEY);
  preferences.load();
  store.load(storedProgress);
};

/**
 * Coordinates persistence. Each part owns its own state:
 *
 * - `PersistenceState`: whether progress can be saved, & quarantine.
 * - `StoredProgress`: the stored value this tab last knew & the save timer.
 * - `ProgressWrites`: every write of progress, under the Web Lock.
 * - `StoredPreferences`: the preferences stored beside it.
 */
const createProgressRepository = (
  live: Stateful<LiveProgress>,
  environment: ProgressRepositoryEnvironment,
  statusChanged: (status: PersistenceStatus) => void,
): ProgressRepository => {
  const persistence = new PersistenceState(environment, statusChanged);
  const store = new StoredProgress(live, environment, persistence);
  const writes = new ProgressWrites(store, environment);
  const preferences = new StoredPreferences(live, environment, persistence);
  const stopListening = listenToWindow(environment, { preferences, store, writes });

  return {
    get clockBase() {
      return store.pendingExplicitJson ?? store.lastReadableValue;
    },
    dismissWarning: () => {
      persistence.dismissWarning();
    },
    dispose: () => {
      store.dispose();
      stopListening();
    },
    enableAfterReplace: () => {
      persistence.enableAfterReplace();
    },
    merge: (imported, options = {}) => writes.imports.merge(imported, options),
    get newerDataBlocked() {
      return persistence.newerDataBlocked;
    },
    onExternalChange: (listener) => store.onExternalChange(listener),
    read: () => {
      loadStored(environment, preferences, store);
    },
    readStored: () => store.readStored(),
    replace: (options) => {
      writes.replace(options);
    },
    savePreferences: () => {
      preferences.save();
    },
    schedule: (json) => {
      writes.schedule(json);
    },
    serialize: () => store.serialize(),
    status: () => persistence.status(),
    write: (intent) => writes.request(intent),
    writeLocal: (update) => writes.request({ kind: "local", update }),
  };
};

export { createProgressRepository };
