import { afterEach, describe, expect, it, vi } from "vitest";

import { memoryStorage as makeStorage } from "#lib/test-utils/memory-storage.js";
import { readStored } from "#lib/test-utils/read-stored.js";
import { CURRENT_SERIALIZATION_VERSION } from "#lib/types/user-progress.js";

/** A version only a later build than this one writes. */
const NEWER_VERSION = CURRENT_SERIALIZATION_VERSION + 1;

interface TestWindow {
  addEventListener: (type: string, listener: EventListenerOrEventListenerObject) => void;
  dispatch: (
    type: "pagehide" | "pageshow" | "storage",
    event?: Partial<PageTransitionEvent> | Partial<StorageEvent>,
  ) => void;
}

const buildMinimalState = (renown = 0, version = 1): string =>
  JSON.stringify({
    progress: {
      almanac: [],
      almanacRecipes: [],
      animalCosmetics: {},
      animals: {},
      cosmetics: [],
      dates: [],
      heartLevels: {},
      mineFloor: 0,
      museum: [],
      petCosmetics: [],
      petSkins: [],
      questStates: {},
      renown,
      skillLevels: {},
      spells: [],
      unlockedPerks: [],
    },
    version,
    worldState: { season: "spring", weather: "calm" },
  });

const parseObject = (json: string): object => JSON.parse(json) as object;

const onManualLane = (json: string): string =>
  JSON.stringify({ ...parseObject(json), local: { trackingLane: "manual" } });

const failingStorage = (data: Record<string, string>): Storage => {
  const base = makeStorage(data);
  base.setItem = () => {
    throw new DOMException("Quota exceeded", "QuotaExceededError");
  };
  return base;
};

const makeWindow = (): TestWindow => {
  const listeners = new Map<string, EventListener[]>();
  return {
    addEventListener: (type, listener) => {
      const registered = listeners.get(type) ?? [];
      registered.push(
        typeof listener === "function"
          ? listener
          : (event) => {
              listener.handleEvent(event);
            },
      );
      listeners.set(type, registered);
    },
    dispatch: (type, event = {}) => {
      for (const listener of listeners.get(type) ?? []) {
        listener({ type, ...event } as Event);
      }
    },
  };
};

const quarantineFailureStorage = (data: Record<string, string>): Storage => {
  const base = makeStorage(data);
  const setItem = base.setItem.bind(base);
  base.setItem = (key, value) => {
    if (key === "mistria-fyi:progress-quarantine") {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    }
    setItem(key, value);
  };
  return base;
};

const transientReadFailureStorage = (data: Record<string, string>): Storage => {
  const base = makeStorage(data);
  const getItem = base.getItem.bind(base);
  let shouldFail = true;
  base.getItem = (key) => {
    if (shouldFail) {
      shouldFail = false;
      throw new DOMException("Access denied", "SecurityError");
    }
    return getItem(key);
  };
  return base;
};

const reloadStore = async () => {
  vi.resetModules();
  const store = await import("#lib/stores/user-state.svelte.js");
  store.userState.loadFromStorage();
  return store;
};

const openStore = async (storage: Storage, testWindow = makeWindow()) => {
  vi.stubGlobal("window", testWindow);
  vi.stubGlobal("localStorage", storage);
  vi.resetModules();
  return import("#lib/stores/user-state.svelte.js");
};

const openHydratedStore = async (storage: Storage) => {
  vi.useFakeTimers();
  const testWindow = makeWindow();
  const store = await openStore(storage, testWindow);
  store.userState.loadFromStorage();
  return { ...store, testWindow };
};

type TestStore = Awaited<ReturnType<typeof openStore>>["userState"];

const flushPendingSave = async (debounceMs: number) => {
  vi.advanceTimersByTime(debounceMs);
  await vi.runAllTimersAsync();
};

const writeFromOtherTab = (
  { storage, testWindow }: { storage: Storage; testWindow: TestWindow },
  key: string,
  newValue: string,
) => {
  storage.setItem(key, newValue);
  testWindow.dispatch("storage", { key, newValue, storageArea: storage });
};

const withRenownOnManualLane = (json: string, renown: number) => {
  const incoming = JSON.parse(json) as { progress: { renown: number } };
  incoming.progress.renown = renown;
  return JSON.stringify({ local: { trackingLane: "manual" }, ...incoming });
};

const tearDown = () => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
};

const loadLegacyProgressAndPreferences = async () => {
  vi.useFakeTimers();
  vi.stubGlobal("window", makeWindow());
  const storage = makeStorage({
    "mistria-fyi:preferences": JSON.stringify({
      showSpoilers: true,
    }),
  });
  vi.stubGlobal("localStorage", storage);
  vi.resetModules();

  const { userState } = await import("#lib/stores/user-state.svelte.js");
  userState.loadFromStorage();
  return { storage, userState };
};

const saveNewerPreferences = async (storage: Storage, userState: TestStore) => {
  // Another tab wrote first, but its event arrives only after this tab's own write.
  const stale = JSON.stringify({ showSpoilers: false });
  storage.setItem("mistria-fyi:preferences", stale);
  userState.toggleShowSpoilers();
  await vi.runAllTimersAsync();
  const newer = storage.getItem("mistria-fyi:preferences");
  return { newer, stale };
};

describe("hydration & device preferences", () => {
  afterEach(tearDown);

  it("does not overwrite persisted progress before hydration restores it", async () => {
    vi.useFakeTimers();
    const stored = buildMinimalState(25);
    const storage = makeStorage({ "mistria-fyi:progress": stored });
    const { PERSIST_DEBOUNCE_MS, userState } = await openStore(storage);

    await flushPendingSave(PERSIST_DEBOUNCE_MS);

    expect(storage.getItem("mistria-fyi:progress")).toBe(stored);

    userState.loadFromStorage();

    expect(userState.state.progress.renown).toBe(25);
  });

  it("saves preferences under their own key once storage has been read", async () => {
    const { storage, userState } = await loadLegacyProgressAndPreferences();
    userState.setEverythingGrouping("source");
    await vi.runAllTimersAsync();

    expect(readStored(storage, "mistria-fyi:preferences")).toStrictEqual({
      everythingGrouping: "source",
      showSpoilers: true,
    });
    expect(JSON.parse(userState.exportBackup())).not.toHaveProperty("everythingGrouping");
  });

  it("applies preference updates from another tab", async () => {
    const storage = makeStorage({});
    const { userState, testWindow } = await openHydratedStore(storage);
    const incoming = JSON.stringify({
      everythingGrouping: "source",
      showSpoilers: true,
    });
    writeFromOtherTab({ storage, testWindow }, "mistria-fyi:preferences", incoming);

    expect(userState.state.everythingGrouping).toBe("source");
    expect(userState.state.showSpoilers).toBe(true);

    await Promise.resolve();

    expect(storage.getItem("mistria-fyi:preferences")).toBe(incoming);
  });

  it("ignores a stale preference event after this tab saved newer preferences", async () => {
    const storage = makeStorage({});
    const { userState, testWindow } = await openHydratedStore(storage);
    const { newer, stale } = await saveNewerPreferences(storage, userState);

    expect(readStored(storage, "mistria-fyi:preferences")).toMatchObject({ showSpoilers: true });

    testWindow.dispatch("storage", {
      key: "mistria-fyi:preferences",
      newValue: stale,
      storageArea: storage,
    });
    await vi.runAllTimersAsync();

    expect(userState.state.showSpoilers).toBe(true);
    expect(storage.getItem("mistria-fyi:preferences")).toBe(newer);
  });
});

const storageWithRetiredFields = () => {
  const parsed = JSON.parse(buildMinimalState(25)) as Record<string, unknown>;
  parsed.retiredSetting = { enabled: true };
  (parsed.progress as Record<string, unknown>).retiredProgress = ["dropped"];
  (parsed.worldState as Record<string, unknown>).retiredDetail = "dropped";
  const storage = makeStorage({ "mistria-fyi:progress": JSON.stringify(parsed) });
  return storage;
};

const saveRenown = async (userState: TestStore, PERSIST_DEBOUNCE_MS: number) => {
  await saveEditedRenown(userState, PERSIST_DEBOUNCE_MS, 10);
};

const saveAndReadLaterRenown = async (
  storage: Storage,
  userState: TestStore,
  PERSIST_DEBOUNCE_MS: number,
) => {
  await saveEditedRenown(userState, PERSIST_DEBOUNCE_MS, 11);

  const saved = readStored(storage, "mistria-fyi:progress") as {
    progress: { renown: number };
  };
  return saved;
};

describe("progress updates across tabs", () => {
  afterEach(tearDown);

  it("drops unrecognized fields when saving", async () => {
    const storage = storageWithRetiredFields();
    const { PERSIST_DEBOUNCE_MS, userState } = await openHydratedStore(storage);
    await saveEditedRenown(userState, PERSIST_DEBOUNCE_MS, 26);

    const saved = readStored(storage, "mistria-fyi:progress") as Record<string, unknown>;

    expect(saved.version).toBe(CURRENT_SERIALIZATION_VERSION);
    expect(saved).not.toHaveProperty("retiredSetting");
    expect(saved.progress).not.toHaveProperty("retiredProgress");
    expect(saved.worldState).not.toHaveProperty("retiredDetail");
    expect((saved.progress as Record<string, unknown>).renown).toBe(26);
  });

  it("applies storage updates from another tab without echoing them", async () => {
    const storage = makeStorage({ "mistria-fyi:progress": buildMinimalState(1) });
    const { PERSIST_DEBOUNCE_MS, userState, testWindow } = await openHydratedStore(storage);
    const incoming = withRenownOnManualLane(userState.exportBackup(), 42);
    userState.setRenown(10);
    writeFromOtherTab({ storage, testWindow }, "mistria-fyi:progress", incoming);
    await flushPendingSave(PERSIST_DEBOUNCE_MS);

    expect(userState.state.progress.renown).toBe(42);
    expect(storage.getItem("mistria-fyi:progress")).toBe(incoming);
  });

  it("adopts another tab's write when its storage event was missed", async () => {
    const storage = makeStorage({ "mistria-fyi:progress": buildMinimalState(1) });
    const { PERSIST_DEBOUNCE_MS, userState } = await openHydratedStore(storage);
    const incoming = withRenownOnManualLane(userState.exportBackup(), 42);
    storage.setItem("mistria-fyi:progress", incoming);
    await saveRenown(userState, PERSIST_DEBOUNCE_MS);

    expect(userState.state.progress.renown).toBe(42);
    expect(storage.getItem("mistria-fyi:progress")).toBe(incoming);

    const saved = await saveAndReadLaterRenown(storage, userState, PERSIST_DEBOUNCE_MS);

    expect(saved.progress.renown).toBe(11);
  });

  it("keeps saving after another tab clears storage", async () => {
    const storage = makeStorage({ "mistria-fyi:progress": buildMinimalState(1) });
    const { PERSIST_DEBOUNCE_MS, userState, testWindow } = await openHydratedStore(storage);
    storage.clear();
    testWindow.dispatch("storage", { key: null, newValue: null, storageArea: storage });
    await saveEditedRenown(userState, PERSIST_DEBOUNCE_MS, 11);

    const saved = readStored(storage, "mistria-fyi:progress") as {
      progress: { renown: number };
    };

    expect(saved.progress.renown).toBe(11);
  });

  it("resyncs from storage when restored from the back/forward cache", async () => {
    const storage = makeStorage({ "mistria-fyi:progress": buildMinimalState(1) });
    const { userState, testWindow } = await openHydratedStore(storage);
    const incomingState = JSON.parse(userState.exportBackup()) as {
      progress: { renown: number };
    };
    incomingState.progress.renown = 42;
    storage.setItem("mistria-fyi:progress", JSON.stringify(incomingState));
    testWindow.dispatch("pageshow", { persisted: true });

    expect(userState.state.progress.renown).toBe(42);
  });
});

const withNewerVersion = (userState: TestStore) => {
  const futureState = JSON.parse(userState.exportBackup()) as Record<string, unknown>;
  futureState.version = NEWER_VERSION;
  const future = JSON.stringify(futureState);
  return future;
};

const openNewerProgress = async () => {
  const future = buildMinimalState(7, NEWER_VERSION);
  const storage = makeStorage({ "mistria-fyi:progress": future });
  const { PERSIST_DEBOUNCE_MS, userState } = await openHydratedStore(storage);

  expect({
    persistenceFailed: userState.persistenceFailed,
    persistenceFailureKind: userState.persistenceFailureKind,
    unreadableData: userState.unreadableData,
  }).toStrictEqual({
    persistenceFailed: true,
    persistenceFailureKind: "newer-data",
    unreadableData: null,
  });
  expect(userState.state.progress.renown).toBe(0);

  return { PERSIST_DEBOUNCE_MS, future, storage, userState };
};

const replaceNewerProgressLocally = async (userState: TestStore, PERSIST_DEBOUNCE_MS: number) => {
  userState.setRenown(3);
  userState.resetAll();

  expect(userState.restoreBackup(buildMinimalState(25))).toStrictEqual({ ok: true });

  await flushPendingSave(PERSIST_DEBOUNCE_MS);
};

const openForVerbatimExport = async () => {
  const testWindow = makeWindow();
  const future = buildMinimalState(7, NEWER_VERSION);
  const storage = makeStorage({ "mistria-fyi:progress": future });
  const { userState } = await openStore(storage, testWindow);
  userState.loadFromStorage();
  userState.setRenown(3);
  return { future, storage, testWindow, userState };
};

const clearNewerProgressFromAnotherTab = async () => {
  const storage = makeStorage({ "mistria-fyi:progress": buildMinimalState(7, NEWER_VERSION) });
  const { PERSIST_DEBOUNCE_MS, userState, testWindow } = await openHydratedStore(storage);
  storage.clear();
  testWindow.dispatch("storage", { key: null, newValue: null, storageArea: storage });

  expect(userState.persistenceFailed).toBe(false);

  return { PERSIST_DEBOUNCE_MS, storage, testWindow, userState };
};

const expectSavingResumesAfterClear = async (
  snapshot: Awaited<ReturnType<typeof clearNewerProgressFromAnotherTab>>,
) => {
  const { PERSIST_DEBOUNCE_MS, storage, userState } = snapshot;
  await userState.startTrackingByHand();
  await saveEditedRenown(userState, PERSIST_DEBOUNCE_MS, 3);

  expect(readStored(storage, "mistria-fyi:progress")).toMatchObject({
    progress: { renown: 3 },
  });
};

describe("progress from newer versions", () => {
  afterEach(tearDown);

  it("blocks a stale tab from overwriting a newer serialization version", async () => {
    const storage = makeStorage({ "mistria-fyi:progress": buildMinimalState(1) });
    const { PERSIST_DEBOUNCE_MS, userState, testWindow } = await openHydratedStore(storage);
    const future = withNewerVersion(userState);
    userState.setRenown(10);
    writeFromOtherTab({ storage, testWindow }, "mistria-fyi:progress", future);
    await flushPendingSave(PERSIST_DEBOUNCE_MS);

    expect(storage.getItem("mistria-fyi:progress")).toBe(future);
    expect(storage.getItem("mistria-fyi:progress-quarantine")).toBeNull();
    expect({
      persistenceFailed: userState.persistenceFailed,
      persistenceFailureKind: userState.persistenceFailureKind,
      unreadableData: userState.unreadableData,
    }).toStrictEqual({
      persistenceFailed: true,
      persistenceFailureKind: "newer-data",
      unreadableData: null,
    });
  });

  it("leaves a newer build's progress untouched, even after an explicit replace", async () => {
    const { future, PERSIST_DEBOUNCE_MS, storage, userState } = await openNewerProgress();
    await replaceNewerProgressLocally(userState, PERSIST_DEBOUNCE_MS);

    expect(storage.getItem("mistria-fyi:progress")).toBe(future);
    expect(storage.getItem("mistria-fyi:progress-quarantine")).toBeNull();
    expect(userState.persistenceFailureKind).toBe("newer-data");
  });

  it("exports a newer build's stored progress verbatim, never the defaults in memory", async () => {
    const { future, storage, testWindow, userState } = await openForVerbatimExport();

    expect(userState.exportBackup()).toBe(future);

    // Another tab on the newer build saves again; the export follows what's stored.
    const later = buildMinimalState(9, NEWER_VERSION);
    writeFromOtherTab({ storage, testWindow }, "mistria-fyi:progress", later);

    expect(userState.exportBackup()).toBe(later);
    // The newer build reads it back; this build refuses it rather than restoring defaults.
    expect(userState.restoreBackup(userState.exportBackup())).toStrictEqual({
      error: "newer-version",
      ok: false,
    });
  });

  it("resumes saving once another tab clears or rewrites the newer progress", async () => {
    const snapshot = await clearNewerProgressFromAnotherTab();
    const { storage, testWindow, userState } = snapshot;
    await expectSavingResumesAfterClear(snapshot);

    const future = buildMinimalState(7, NEWER_VERSION);
    writeFromOtherTab({ storage, testWindow }, "mistria-fyi:progress", future);

    expect(userState.persistenceFailureKind).toBe("newer-data");

    const current = buildMinimalState(11);
    writeFromOtherTab({ storage, testWindow }, "mistria-fyi:progress", current);

    expect(userState.persistenceFailed).toBe(false);
    expect(userState.state.progress.renown).toBe(11);
  });
});

const resetAfterLoadingUnreadableData = async () => {
  const invalid = "{not json";
  const storage = makeStorage({ "mistria-fyi:progress": invalid });
  const first = await openHydratedStore(storage);
  first.userState.resetAll();
  await flushPendingSave(first.PERSIST_DEBOUNCE_MS);
  return { first, invalid };
};

describe("page hide & unreadable progress", () => {
  afterEach(tearDown);

  it("flushes a pending save when the page is hidden", async () => {
    const storage = makeStorage({ "mistria-fyi:progress": buildMinimalState(1) });
    const { userState, testWindow } = await openHydratedStore(storage);
    userState.setRenown(12);
    await vi.waitFor(() => {
      expect(userState.state.progress.renown).toBe(12);
    });

    testWindow.dispatch("pagehide");

    const saved = readStored(storage, "mistria-fyi:progress") as {
      progress: { renown: number };
    };

    expect(saved.progress.renown).toBe(12);
  });

  it("quarantines invalid persisted data without overwriting it", async () => {
    const invalid = "{not json";
    const storage = makeStorage({ "mistria-fyi:progress": invalid });
    const { PERSIST_DEBOUNCE_MS, userState } = await openHydratedStore(storage);

    await flushPendingSave(PERSIST_DEBOUNCE_MS);

    expect(storage.getItem("mistria-fyi:progress")).toBe(invalid);
    expect(storage.getItem("mistria-fyi:progress-quarantine")).toBe(invalid);
    expect(userState.persistenceFailed).toBe(true);
    expect(userState.persistenceFailureKind).toBe("unreadable");
    expect(userState.unreadableData).toBe(invalid);
  });

  it("keeps unreadable data downloadable after a reset & a later visit", async () => {
    const { first, invalid } = await resetAfterLoadingUnreadableData();

    expect(first.userState.unreadableData).toBe(invalid);

    const second = await reloadStore();

    expect(second.userState.persistenceFailed).toBe(false);
    expect(second.userState.unreadableData).toBe(invalid);
  });

  it("keeps unreadable data in memory when quarantine fails", async () => {
    const invalid = "{not json";
    const { userState } = await openStore(
      quarantineFailureStorage({ "mistria-fyi:progress": invalid }),
    );
    userState.loadFromStorage();

    expect(userState.persistenceFailureKind).toBe("unreadable");
    expect(userState.unreadableData).toBe(invalid);
  });

  it("reports unavailable storage separately from unreadable data", async () => {
    const { PERSIST_DEBOUNCE_MS, userState } = await openHydratedStore(failingStorage({}));
    await saveEditedRenown(userState, PERSIST_DEBOUNCE_MS, 3);

    expect(userState.persistenceFailed).toBe(true);
    expect(userState.persistenceFailureKind).toBe("unavailable");
    expect(userState.unreadableData).toBeNull();
  });
});

const importAfterLoadingUnreadableData = async () => {
  const invalid = "{not json";
  const storage = makeStorage({ "mistria-fyi:progress": invalid });
  const first = await openHydratedStore(storage);
  void first.userState.mergeFromSave({ mineFloor: 10, renown: 25 });
  await flushPendingSave(first.PERSIST_DEBOUNCE_MS);
  return { first, invalid, storage };
};

const expectReplacementStillBlocked = async (
  userState: TestStore,
  PERSIST_DEBOUNCE_MS: number,
  stored: { invalid: string; storage: Storage },
) => {
  const { invalid, storage } = stored;

  expect(userState.restoreBackup(buildMinimalState(25))).toStrictEqual({ ok: true });

  await flushPendingSave(PERSIST_DEBOUNCE_MS);

  expect(storage.getItem("mistria-fyi:progress")).toBe(invalid);
  expect(storage.getItem("mistria-fyi:progress-quarantine")).toBeNull();
  expect(userState.persistenceFailed).toBe(true);
};

describe("replacing unreadable progress", () => {
  afterEach(tearDown);

  it("persists an explicit backup restore after quarantining invalid data", async () => {
    const invalid = "{not json";
    const storage = makeStorage({ "mistria-fyi:progress": invalid });
    const { PERSIST_DEBOUNCE_MS, userState } = await openHydratedStore(storage);

    expect(userState.restoreBackup(buildMinimalState(25))).toStrictEqual({ ok: true });

    const expected = JSON.stringify({
      local: { trackingLane: "manual" },
      ...parseObject(userState.exportBackup()),
    });
    await flushPendingSave(PERSIST_DEBOUNCE_MS);

    expect(storage.getItem("mistria-fyi:progress")).toBe(expected);
    expect(storage.getItem("mistria-fyi:progress-quarantine")).toBe(invalid);
    expect(userState.persistenceFailed).toBe(false);
  });

  it("persists a save re-import after quarantining invalid data across a fresh load", async () => {
    const { first, invalid, storage } = await importAfterLoadingUnreadableData();

    expect(storage.getItem("mistria-fyi:progress-quarantine")).toBe(invalid);
    expect(first.userState.persistenceFailed).toBe(false);

    const second = await reloadStore();

    expect({
      mineFloor: second.userState.state.progress.mineFloor,
      renown: second.userState.state.progress.renown,
    }).toStrictEqual({
      mineFloor: 10,
      renown: 25,
    });
    expect(second.userState.persistenceFailed).toBe(false);
  });

  it("keeps a save re-import gated when quarantine fails", async () => {
    const invalid = "{not json";
    const storage = quarantineFailureStorage({ "mistria-fyi:progress": invalid });
    const { PERSIST_DEBOUNCE_MS, userState } = await openHydratedStore(storage);
    void userState.mergeFromSave({ renown: 25 });
    await flushPendingSave(PERSIST_DEBOUNCE_MS);

    expect(storage.getItem("mistria-fyi:progress")).toBe(invalid);
    expect(userState.persistenceFailed).toBe(true);
  });

  it("persists an explicit reset after quarantining invalid data", async () => {
    const invalid = "{not json";
    const storage = makeStorage({ "mistria-fyi:progress": invalid });
    const { PERSIST_DEBOUNCE_MS, userState } = await openHydratedStore(storage);
    userState.resetAll();

    await flushPendingSave(PERSIST_DEBOUNCE_MS);

    expect(storage.getItem("mistria-fyi:progress")).not.toBe(invalid);
    expect(storage.getItem("mistria-fyi:progress-quarantine")).toBe(invalid);
    expect(userState.persistenceFailed).toBe(false);
  });

  it("keeps explicit replacements gated when quarantine fails", async () => {
    const invalid = "{not json";
    const storage = quarantineFailureStorage({ "mistria-fyi:progress": invalid });
    const { PERSIST_DEBOUNCE_MS, userState } = await openHydratedStore(storage);
    await expectReplacementStillBlocked(userState, PERSIST_DEBOUNCE_MS, { invalid, storage });

    const reloaded = await reloadStore();
    await vi.runAllTimersAsync();

    expect(reloaded.userState.state.progress.renown).toBe(0);
    expect(reloaded.userState.persistenceFailureKind).toBe("unreadable");
    expect(reloaded.userState.unreadableData).toBe(invalid);
    expect(storage.getItem("mistria-fyi:progress")).toBe(invalid);
  });
});

const openBeforeFirstWriteFailure = async () => {
  vi.useFakeTimers();
  vi.stubGlobal("window", makeWindow());
  const stored = buildMinimalState();
  vi.stubGlobal("localStorage", makeStorage({ "mistria-fyi:progress": stored }));
  vi.resetModules();

  const { PERSIST_DEBOUNCE_MS, userState } = await import("#lib/stores/user-state.svelte.js");
  userState.loadFromStorage();

  expect(userState.persistenceFailureGeneration).toBe(0);

  return { PERSIST_DEBOUNCE_MS, stored, userState };
};

const triggerFirstWriteFailure = async (
  userState: TestStore,
  stored: string,
  PERSIST_DEBOUNCE_MS: number,
) => {
  await userState.startTrackingByHand();

  // Switch to failing storage
  vi.stubGlobal(
    "localStorage",
    failingStorage({
      "mistria-fyi:progress": onManualLane(stored),
    }),
  );

  // Trigger a state change that fires the auto-save effect
  userState.setRenown(1);
  // Flush the 300ms debounce
  await flushPendingSave(PERSIST_DEBOUNCE_MS);

  expect(userState.persistenceFailed).toBe(true);

  const gen1 = userState.persistenceFailureGeneration;
  return gen1;
};

const saveEditedRenown = async (userState: TestStore, debounceMs: number, renown: number) => {
  userState.setRenown(renown);
  await flushPendingSave(debounceMs);
};

const expectReadState = (
  storage: Storage,
  userState: TestStore,
  { failed, failureKind }: { failed: boolean; failureKind: string },
) => {
  expect(userState.persistenceFailed).toBe(failed);
  // A refused read leaves the saved progress out of memory and sets the warning.
  expect(userState.persistenceFailureKind).toBe(failureKind);
  expect(storage.getItem("mistria-fyi:progress-quarantine")).toBeNull();
};

const expectRenownAfterReload = async (renown: number) => {
  const { userState } = await reloadStore();

  expect(userState.state.progress.renown).toBe(renown);
  expect(userState.persistenceFailed).toBe(false);
};

describe("persistence warnings & failed reads", () => {
  afterEach(tearDown);

  it("keeps warning state active when blocked persistence is dismissed", async () => {
    const { userState } = await openHydratedStore(
      makeStorage({ "mistria-fyi:progress": "{not json" }),
    );
    const generation = userState.persistenceFailureGeneration;

    userState.dismissPersistenceWarning();

    expect(userState.persistenceFailed).toBe(true);
    expect(userState.persistenceFailureGeneration).toBeGreaterThan(generation);
  });

  it("preserves progress after a failed read, including across a fresh load", async () => {
    const stored = buildMinimalState(25);
    const storage = transientReadFailureStorage({ "mistria-fyi:progress": stored });
    const { PERSIST_DEBOUNCE_MS, userState } = await openHydratedStore(storage);
    await saveEditedRenown(userState, PERSIST_DEBOUNCE_MS, 9);

    expect(storage.getItem("mistria-fyi:progress")).toBe(stored);
    expect(readStored(storage, "mistria-fyi:progress")).toMatchObject({ progress: { renown: 25 } });

    expectReadState(storage, userState, { failed: true, failureKind: "load-blocked" });
    await expectRenownAfterReload(25);
  });

  it("starts saving after an absent key, including across a fresh load", async () => {
    const storage = makeStorage({});
    const { PERSIST_DEBOUNCE_MS, userState } = await openHydratedStore(storage);
    await userState.startTrackingByHand();
    await saveEditedRenown(userState, PERSIST_DEBOUNCE_MS, 9);

    const exported = parseObject(userState.exportBackup());
    const saved = JSON.stringify({ local: { trackingLane: "manual" }, ...exported });

    expect(storage.getItem("mistria-fyi:progress")).toBe(saved);
    expect(readStored(storage, "mistria-fyi:progress")).toMatchObject({ progress: { renown: 9 } });

    expectReadState(storage, userState, { failed: false, failureKind: "unavailable" });
    await expectRenownAfterReload(9);
  });

  it("increments on each failed write so the effect reruns", async () => {
    const { PERSIST_DEBOUNCE_MS, stored, userState } = await openBeforeFirstWriteFailure();
    const gen1 = await triggerFirstWriteFailure(userState, stored, PERSIST_DEBOUNCE_MS);

    expect(gen1).toBeGreaterThan(0);

    // Second failure should produce a new generation
    await saveEditedRenown(userState, PERSIST_DEBOUNCE_MS, 2);

    expect(userState.persistenceFailureGeneration).toBeGreaterThan(gen1);
  });
});

const enableAndTriggerWriteFailure = async (
  userState: TestStore,
  stored: string,
  PERSIST_DEBOUNCE_MS: number,
) => {
  await userState.startTrackingByHand();

  vi.stubGlobal(
    "localStorage",
    failingStorage({
      "mistria-fyi:progress": onManualLane(stored),
    }),
  );

  // First failure
  await saveEditedRenown(userState, PERSIST_DEBOUNCE_MS, 1);
};

describe("dismissing failed write warnings", () => {
  afterEach(tearDown);

  it("resets generation to zero after dismiss", async () => {
    const stored = buildMinimalState();
    const { PERSIST_DEBOUNCE_MS, userState } = await openHydratedStore(
      makeStorage({ "mistria-fyi:progress": stored }),
    );
    await userState.startTrackingByHand();

    vi.stubGlobal(
      "localStorage",
      failingStorage({
        "mistria-fyi:progress": onManualLane(stored),
      }),
    );
    await saveEditedRenown(userState, PERSIST_DEBOUNCE_MS, 1);

    expect(userState.persistenceFailed).toBe(true);

    userState.dismissPersistenceWarning();

    expect(userState.persistenceFailed).toBe(false);
    expect(userState.persistenceFailureGeneration).toBe(0);
  });

  it("increments again after dismiss when writes keep failing", async () => {
    const stored = buildMinimalState();
    const { PERSIST_DEBOUNCE_MS, userState } = await openHydratedStore(
      makeStorage({ "mistria-fyi:progress": stored }),
    );
    await enableAndTriggerWriteFailure(userState, stored, PERSIST_DEBOUNCE_MS);

    expect(userState.persistenceFailed).toBe(true);

    // Dismiss
    userState.dismissPersistenceWarning();

    expect(userState.persistenceFailed).toBe(false);

    // Another failure after dismiss
    await saveEditedRenown(userState, PERSIST_DEBOUNCE_MS, 2);

    expect(userState.persistenceFailed).toBe(true);
    expect(userState.persistenceFailureGeneration).toBeGreaterThan(0);
  });
});
