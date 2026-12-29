import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { userState } from "#lib/stores/user-state.svelte.js";
import { memoryStorage } from "#lib/test-utils/memory-storage.js";
import { readStored } from "#lib/test-utils/read-stored.js";
import { requireKind } from "#lib/test-utils/require-kind.js";
import type { ItemId, QuestId, VillagerId } from "#lib/types/tracker-data.js";
import { CURRENT_SERIALIZATION_VERSION } from "#lib/types/user-progress.js";

const PROGRESS_KEY = "mistria-fyi:progress";
const WRITE_LOCK = "mistria-fyi:progress-write";
/** A version only a later build than this one writes. */
const NEWER_VERSION = CURRENT_SERIALIZATION_VERSION + 1;

interface TestWindow {
  addEventListener: (type: string, listener: EventListener) => void;
  dispatch: (type: "pagehide" | "storage", event?: Partial<StorageEvent>) => void;
}

interface StoreModule {
  PERSIST_DEBOUNCE_MS: number;
  userState: typeof userState;
}

const buildState = (renown: number, extra: Record<string, unknown> = {}, version = 1): string =>
  JSON.stringify({
    progress: {
      almanac: [],
      animalCosmetics: {},
      animals: {},
      cosmetics: [],
      mineFloor: 0,
      museum: [],
      renown,
      spells: [],
    },
    version,
    worldState: { season: "spring", weather: "calm" },
    ...extra,
  });

const storedRenown = (storage: Storage): number | undefined => {
  const parsed = JSON.parse(storage.getItem(PROGRESS_KEY) ?? "null") as {
    progress: { renown: number };
  } | null;
  return parsed?.progress.renown;
};

const makeWindow = (): TestWindow => {
  const listeners = new Map<string, EventListener[]>();
  return {
    addEventListener: (type, listener) => {
      listeners.set(type, [...(listeners.get(type) ?? []), listener]);
    },
    dispatch: (type, event = {}) => {
      for (const listener of listeners.get(type) ?? []) {
        listener({ type, ...event } as Event);
      }
    },
  };
};

const waitForLockTurn = async (previous: Promise<undefined>) => {
  await previous;
  await nextTask();
};

/**
 * A `LockManager` shared by every tab in a test: requests for one name run one at a time, in
 * order, each in a later task than the request. `held` says whether a callback is running.
 */
const sharedLocks = () => {
  const state = { held: false, requests: [] as string[] };
  let tail: Promise<undefined> = Promise.resolve(undefined);
  const locks = {
    request: async (name: string, task: () => unknown): Promise<unknown> => {
      state.requests.push(name);
      const previous = tail;
      const { promise, resolve: release } = Promise.withResolvers<undefined>();
      tail = promise;
      try {
        await waitForLockTurn(previous);
        state.held = true;
        return await task();
      } finally {
        state.held = false;
        release(undefined);
      }
    },
  };
  return { locks, state };
};

const nextTask = async (): Promise<void> => {
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, 0);
  await promise;
};

/** Records every progress write & whether the shared lock was held when it happened. */
const recordingStorage = (entries: Record<string, string>, lockState?: { held: boolean }) => {
  const storage = memoryStorage(entries);
  const writes: { held: boolean; value: string }[] = [];
  const setItem = storage.setItem.bind(storage);
  storage.setItem = (key, value) => {
    if (key === PROGRESS_KEY) {
      writes.push({ held: lockState?.held ?? false, value });
    }
    setItem(key, value);
  };
  return { storage, writes };
};

/** Loads a fresh store module as one tab, against the shared storage & locks already stubbed. */
const openTab = async (): Promise<{ tabWindow: TestWindow } & StoreModule> => {
  const tabWindow = makeWindow();
  vi.stubGlobal("window", tabWindow);
  vi.resetModules();
  const module = await import("#lib/stores/user-state.svelte.js");
  module.userState.loadFromStorage();
  return { ...module, tabWindow };
};

const settle = async (debounceMs: number): Promise<void> => {
  await vi.advanceTimersByTimeAsync(debounceMs);
  await vi.runAllTimersAsync();
};

type WriteLocks = ReturnType<typeof sharedLocks>["locks"];

const openWithStorage = async (storage: Storage, locks?: object) => {
  vi.stubGlobal("localStorage", storage);
  vi.stubGlobal("navigator", { locks });
  return openTab();
};

const holdWriteLock = async (locks: WriteLocks) => {
  const gate = Promise.withResolvers<undefined>();
  const held = locks.request(WRITE_LOCK, () => gate.promise);
  await vi.advanceTimersByTimeAsync(1);
  return async () => {
    gate.resolve(undefined);
    await held;
  };
};

type ReleaseLock = Awaited<ReturnType<typeof holdWriteLock>>;

const openLockedTab = async () => {
  const { locks } = sharedLocks();
  const storage = memoryStorage({ [PROGRESS_KEY]: buildState(1) });
  const tab = await openWithStorage(storage, locks);
  return { locks, storage, tab };
};

const openBlockedTab = async () => {
  const setup = await openLockedTab();
  const release = await holdWriteLock(setup.locks);
  return { ...setup, release };
};

const releaseAndSettle = async (release: ReleaseLock, debounceMs: number) => {
  await release();
  await settle(debounceMs);
};

const releaseAndAdvance = async (release: ReleaseLock) => {
  await release();
  await vi.advanceTimersByTimeAsync(1);
};

const setUp = () => {
  vi.useFakeTimers();
};

const tearDown = () => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
};

const firstFarm = {
  farmName: "Fern",
  identity: { creationVersion: null, saveNumber: "123" },
  importedAt: 1000,
  playerName: "Ada",
};

const secondFarm = {
  ...firstFarm,
  farmName: "Moss",
  identity: { creationVersion: null, saveNumber: "456" },
};

const askBeforeChangingFarm = async () => {
  const initial = buildState(1, { lastImport: firstFarm }, CURRENT_SERIALIZATION_VERSION);
  const storage = memoryStorage({ [PROGRESS_KEY]: initial });
  const { userState } = await openWithStorage(storage);
  const before = userState.exportBackup();
  const outcome = await userState.mergeFromSave({ mineFloor: 10 }, { metadata: secondFarm });
  const farmPrompt = requireKind(outcome, "ask");

  expect(userState.exportBackup()).toBe(before);
  expect(storage.getItem(PROGRESS_KEY)).toBe(initial);

  return { before, farmPrompt, storage, userState };
};

const askAgainAfterConcurrentFarmChange = async (
  snapshot: Awaited<ReturnType<typeof askBeforeChangingFarm>>,
) => {
  const { before, farmPrompt, storage, userState } = snapshot;
  const thirdFarm = { ...firstFarm, identity: { creationVersion: null, saveNumber: "789" } };
  const other = buildState(12, { lastImport: thirdFarm }, CURRENT_SERIALIZATION_VERSION);
  storage.setItem(PROGRESS_KEY, other);
  const stale = await userState.mergeFromSave(
    { mineFloor: 10 },
    { confirmedFarm: farmPrompt.farm, metadata: secondFarm },
  );
  const updatedPrompt = requireKind(stale, "ask");

  expect(updatedPrompt.farm).not.toBe(farmPrompt.farm);
  expect(storage.getItem(PROGRESS_KEY)).toBe(other);
  expect(userState.exportBackup()).toBe(before);

  return updatedPrompt;
};

const confirmFarmAndReload = async (
  userState: StoreModule["userState"],
  updatedPrompt: Awaited<ReturnType<typeof askBeforeChangingFarm>>["farmPrompt"],
) => {
  const applied = await userState.mergeFromSave(
    { mineFloor: 10 },
    { confirmedFarm: updatedPrompt.farm, metadata: secondFarm },
  );

  expect(applied.kind).toBe("applied");

  const reloaded = await openTab();

  expect(reloaded.userState.state.progress).toMatchObject({ mineFloor: 10, renown: 12 });
  expect(reloaded.userState.state.lastImport).toStrictEqual(secondFarm);

  return reloaded;
};

const startSyncInAnotherTabBeforeImport = async (storage: Storage, release: ReleaseLock) => {
  const synced = buildState(
    12,
    { local: { syncLane: { kind: "computer" } } },
    CURRENT_SERIALIZATION_VERSION,
  );
  storage.setItem(PROGRESS_KEY, synced);
  await releaseAndAdvance(release);
  return synced;
};

const expectConcurrentSyncLaneAfterReload = async () => {
  const reloaded = await openTab();

  expect(reloaded.userState.state.progress).toMatchObject({ mineFloor: 0, renown: 12 });
  expect(reloaded.userState.syncLane).toStrictEqual({ kind: "computer" });
};

const datedWorld = { day: 17, season: "spring", weather: "inclement" };
const undatedWorld = { season: "spring", weather: "inclement" };
const unreadableDay = { season: undefined, weather: undefined };

const importUndatedSave = async (store: StoreModule["userState"], metadata: typeof firstFarm) => {
  const options = { day: unreadableDay, metadata };
  const outcome = await store.mergeFromSave({ mineFloor: 10 }, options);
  if (outcome.kind === "ask") {
    const applied = await store.mergeFromSave(
      { mineFloor: 10 },
      { ...options, confirmedFarm: outcome.farm },
    );
    return { applied: applied.kind === "applied", asked: true };
  }
  return { applied: outcome.kind === "applied", asked: false };
};

const startWithUndatedSave = async (
  store: StoreModule["userState"],
  metadata: typeof firstFarm,
) => {
  const applied = await store.startSyncLane(
    { kind: "computer" },
    { completed: {}, day: unreadableDay, metadata, playtime: 1000 },
  );
  return { applied, asked: false };
};

const openDatedFarm = async () => {
  const initial = buildState(
    1,
    { lastImport: firstFarm, worldState: datedWorld },
    CURRENT_SERIALIZATION_VERSION,
  );
  const { userState: store } = await openWithStorage(memoryStorage({ [PROGRESS_KEY]: initial }));

  expect(store.state.worldState).toStrictEqual(datedWorld);

  return store;
};

describe("farm identity during imports", () => {
  beforeEach(setUp);

  afterEach(tearDown);

  it.each([
    {
      applySave: importUndatedSave,
      asked: true,
      clock: undatedWorld,
      farm: "another farm",
      metadata: secondFarm,
      path: "manual import",
    },
    {
      applySave: startWithUndatedSave,
      asked: false,
      clock: undatedWorld,
      farm: "another farm",
      metadata: secondFarm,
      path: "sync lane start",
    },
    {
      applySave: importUndatedSave,
      asked: false,
      clock: datedWorld,
      farm: "the same farm",
      metadata: firstFarm,
      path: "manual import",
    },
    {
      applySave: startWithUndatedSave,
      asked: false,
      clock: datedWorld,
      farm: "the same farm",
      metadata: firstFarm,
      path: "sync lane start",
    },
  ])(
    "retains the day on $path only for the same farm ($farm)",
    async ({ applySave, asked, clock, metadata }) => {
      const store = await openDatedFarm();

      await expect(applySave(store, metadata)).resolves.toStrictEqual({ applied: true, asked });
      expect(store.state.worldState).toStrictEqual(clock);

      const reloaded = await openTab();

      expect(reloaded.userState.state.worldState).toStrictEqual(clock);
    },
  );

  it("waits for a decision before merging another farm's save", async () => {
    const snapshot = await askBeforeChangingFarm();
    const updatedPrompt = await askAgainAfterConcurrentFarmChange(snapshot);
    const reloaded = await confirmFarmAndReload(snapshot.userState, updatedPrompt);

    await expect(
      reloaded.userState.mergeFromSave({}, { metadata: firstFarm }),
    ).resolves.toMatchObject({ kind: "ask" });
  });

  it("refuses an import when a sync lane starts while the import waits for the lock", async () => {
    const { release, storage, tab } = await openBlockedTab();
    const before = tab.userState.exportBackup();
    const pending = tab.userState.mergeFromSave({ mineFloor: 10 }, { metadata: firstFarm });
    const synced = await startSyncInAnotherTabBeforeImport(storage, release);

    await expect(pending).resolves.toStrictEqual({ kind: "sync-active" });
    expect(tab.userState.exportBackup()).toBe(before);
    expect(storage.getItem(PROGRESS_KEY)).toBe(synced);

    await expectConcurrentSyncLaneAfterReload();
  });
});

const queueAutoSaveUnderLock = async () => {
  const { locks, state } = sharedLocks();
  const { storage, writes } = recordingStorage({ [PROGRESS_KEY]: buildState(1) }, state);
  const tab = await openWithStorage(storage, locks);
  const release = await holdWriteLock(locks);
  tab.userState.setRenown(5);
  await vi.advanceTimersByTimeAsync(tab.PERSIST_DEBOUNCE_MS);

  expect(state.requests).toHaveLength(2);

  return { release, storage, tab, writes };
};

const createWriteLocks = () => sharedLocks().locks;
const noWriteLocks = (): undefined => {};
const rejectingWriteLocks = () => ({
  request: () => Promise.reject(new Error("locks denied")),
});

const dispatchWriteIfDelivered = (
  tab: Awaited<ReturnType<typeof openTab>>,
  value: null | string,
  delivered: boolean,
) => {
  if (delivered) {
    tab.tabWindow.dispatch("storage", { key: PROGRESS_KEY, newValue: value });
  }
};

describe("import metadata & write locks", () => {
  beforeEach(setUp);

  afterEach(tearDown);

  it("persists captured import metadata with the locked merge and hydrates it", async () => {
    const { release, storage, tab } = await openBlockedTab();
    const metadata = {
      farmName: "Fern",
      identity: { creationVersion: null, saveNumber: "123" },
      importedAt: 1000,
      playerName: "Ada",
    };
    void tab.userState.mergeFromSave({ mineFloor: 10 }, { metadata });
    metadata.farmName = "Mutated after confirmation";
    storage.setItem(PROGRESS_KEY, buildState(12));
    await releaseAndSettle(release, tab.PERSIST_DEBOUNCE_MS);
    const loaded = await openTab();

    expect(loaded.userState.state.lastImport).toMatchObject({
      farmName: "Fern",
      identity: { saveNumber: "123" },
      importedAt: 1000,
    });
    expect({
      mineFloor: loaded.userState.state.progress.mineFloor,
      renown: loaded.userState.state.progress.renown,
    }).toStrictEqual({
      mineFloor: 10,
      renown: 12,
    });
  });

  it("keeps a concurrent manual import's metadata during a progress-only merge", async () => {
    const { storage, tab } = await openLockedTab();
    const metadata = {
      farmName: "Fern",
      identity: { creationVersion: null, saveNumber: "123" },
      importedAt: 1000,
      playerName: null,
    };
    storage.setItem(PROGRESS_KEY, buildState(12, { lastImport: metadata }, 2));
    void tab.userState.mergeFromSave({ mineFloor: 10 });
    await settle(tab.PERSIST_DEBOUNCE_MS);

    expect(tab.userState.state.lastImport).toStrictEqual(metadata);
    expect(readStored(storage, PROGRESS_KEY)).toHaveProperty("lastImport", metadata);
  });

  it.each([
    ["locks", createWriteLocks],
    ["no locks", noWriteLocks],
    ["rejected locks", rejectingWriteLocks],
  ] as const)("keeps another tab’s progress when importing with %s", async (_mode, makeLocks) => {
    const storage = memoryStorage({ [PROGRESS_KEY]: buildState(1) });
    const tab = await openWithStorage(storage, makeLocks());
    const other = JSON.parse(buildState(12)) as { progress: { almanac: string[] } };
    other.progress.almanac = ["turnip"];
    storage.setItem(PROGRESS_KEY, JSON.stringify(other));
    tab.userState.toggleMuseumItem("turnip" as ItemId);
    void tab.userState.mergeFromSave({ mineFloor: 10 });
    await settle(tab.PERSIST_DEBOUNCE_MS);

    expect(readStored(storage, PROGRESS_KEY)).toMatchObject({
      progress: { almanac: ["turnip"], mineFloor: 10, museum: ["turnip"], renown: 12 },
    });
    expect(tab.userState.state.progress.renown).toBe(12);
  });

  it.each([false, true])(
    "keeps a captured restore behind a queued auto-save (storage event: %s)",
    async (storageEvent) => {
      const { release, storage, tab, writes } = await queueAutoSaveUnderLock();

      const other = buildState(12);
      storage.setItem(PROGRESS_KEY, other);

      expect(tab.userState.restoreBackup(buildState(20))).toStrictEqual({ ok: true });

      // A storage event can also replace memory while the restore waits for the lock.
      dispatchWriteIfDelivered(tab, other, storageEvent);
      await releaseAndSettle(release, tab.PERSIST_DEBOUNCE_MS);

      expect(storedRenown(storage)).toBe(20);
      expect(tab.userState.state.progress.renown).toBe(20);
      expect(writes.map(({ value }) => storedRenownOf(value))).toStrictEqual([12, 20]);
    },
  );
});

const queueImportThenChangeInputAndEdit = (tab: StoreModule) => {
  const imported = { mineFloor: 10 };
  void tab.userState.mergeFromSave(imported);
  imported.mineFloor = 99;
  tab.userState.setRenown(8);
};

const writeConcurrentFutureAlmanac = (storage: Storage) => {
  const other = JSON.parse(buildState(5)) as { progress: { almanac: string[] } };
  other.progress.almanac = ["turnip", "future-item"];
  storage.setItem(PROGRESS_KEY, JSON.stringify(other));
};

const retryOverlappingImport = async (tab: StoreModule) => {
  const retry = tab.userState.mergeFromSave({ hasUpperFloor: true }, { metadata: firstFarm });
  await settle(tab.PERSIST_DEBOUNCE_MS);

  await expect(retry).resolves.toMatchObject({ kind: "applied" });
};

const queueResetBeforeImport = async () => {
  const { locks, release, storage, tab } = await openBlockedTab();
  tab.userState.resetProgress();
  const between = Promise.withResolvers<undefined>();
  const beforeImport = locks.request(WRITE_LOCK, () => between.promise);
  const pending = tab.userState.mergeFromSave({ mineFloor: 10 }, { metadata: firstFarm });

  await release();
  await vi.advanceTimersByTimeAsync(5);

  expect(storedRenown(storage)).toBe(0);

  return { beforeImport, between, pending, tab };
};

const editBeforeReleasingImport = async (
  context: Awaited<ReturnType<typeof queueResetBeforeImport>>,
) => {
  const { beforeImport, between, tab } = context;
  tab.userState.setRenown(7);
  between.resolve(undefined);
  await beforeImport;
  await settle(tab.PERSIST_DEBOUNCE_MS);
};

describe("edits during queued imports", () => {
  beforeEach(setUp);

  afterEach(tearDown);

  it("captures imports before the caller mutates them & keeps later local edits", async () => {
    const { release, storage, tab } = await openBlockedTab();
    queueImportThenChangeInputAndEdit(tab);
    writeConcurrentFutureAlmanac(storage);
    await releaseAndSettle(release, tab.PERSIST_DEBOUNCE_MS);

    expect(readStored(storage, PROGRESS_KEY)).toMatchObject({
      progress: { almanac: ["future-item", "turnip"], mineFloor: 10, renown: 8 },
    });
  });

  it("refuses an overlapping import in the same tab and keeps later edits", async () => {
    const { release, tab } = await openBlockedTab();
    const first = tab.userState.mergeFromSave({ mineFloor: 10 }, { metadata: firstFarm });
    const overlapping = tab.userState.mergeFromSave(
      { hasUpperFloor: true },
      { metadata: firstFarm },
    );
    tab.userState.setRenown(7);
    await releaseAndSettle(release, tab.PERSIST_DEBOUNCE_MS);

    await expect(first).resolves.toMatchObject({ kind: "applied" });
    await expect(overlapping).resolves.toStrictEqual({ kind: "busy" });

    await retryOverlappingImport(tab);

    const reloaded = await openTab();

    expect(reloaded.userState.state.progress).toMatchObject({
      hasUpperFloor: true,
      mineFloor: 10,
      renown: 7,
    });
  });

  it("keeps a later edit when a queued reset lands before an import", async () => {
    const context = await queueResetBeforeImport();
    await editBeforeReleasingImport(context);

    await expect(context.pending).resolves.toMatchObject({ kind: "applied" });

    const reloaded = await openTab();

    expect(reloaded.userState.state.progress).toMatchObject({ mineFloor: 10, renown: 7 });
  });

  it("keeps an imported marriage when a later edit marks another villager platonic", async () => {
    const { release, tab } = await openBlockedTab();
    const pending = tab.userState.mergeFromSave({
      villagerRelationships: { ["adeline" as VillagerId]: "married" },
    });
    tab.userState.setVillagerRelationship("balor" as VillagerId, "platonic");
    await releaseAndSettle(release, tab.PERSIST_DEBOUNCE_MS);

    await expect(pending).resolves.toMatchObject({ kind: "applied" });

    const reloaded = await openTab();

    expect(reloaded.userState.state.progress.villagerRelationships).toStrictEqual({
      adeline: "married",
      balor: "platonic",
    });
  });

  it("keeps later edits after a captured replacement", async () => {
    const { locks } = sharedLocks();
    const { storage, writes } = recordingStorage({ [PROGRESS_KEY]: buildState(1) });
    const tab = await openWithStorage(storage, locks);
    const release = await holdWriteLock(locks);
    tab.userState.restoreBackup(buildState(20));
    tab.userState.setRenown(21);
    await releaseAndSettle(release, tab.PERSIST_DEBOUNCE_MS);

    expect(writes.map(({ value }) => storedRenownOf(value))).toStrictEqual([20, 21]);
    expect(tab.userState.state.progress.renown).toBe(21);
  });
});

const marryBalorInAnotherTab = (storage: Storage) => {
  const other = JSON.parse(buildState(5)) as {
    progress: { villagerRelationships: Record<string, string> };
  };
  other.progress.villagerRelationships = { balor: "married" };
  storage.setItem(PROGRESS_KEY, JSON.stringify(other));
};

const queueOtherTabsClock = async (weather: "calm" | "inclement") => {
  const { locks, state } = sharedLocks();
  const storage = memoryStorage({ [PROGRESS_KEY]: buildState(1) });
  const starting = await openWithStorage(storage, locks);
  const other = await openTab();
  await settle(other.PERSIST_DEBOUNCE_MS);
  const initial = storage.getItem(PROGRESS_KEY);
  state.requests.length = 0;
  const release = await holdWriteLock(locks);
  await queueClockWrite(other, weather, state);

  return { initial, release, starting, storage };
};

const queueClockWrite = async (
  other: StoreModule,
  weather: "calm" | "inclement",
  state: { requests: string[] },
) => {
  other.userState.setSeason("fall");
  if (weather === "inclement") {
    other.userState.setWeather(weather);
  }
  await vi.advanceTimersByTimeAsync(other.PERSIST_DEBOUNCE_MS);

  expect(state.requests).toStrictEqual([WRITE_LOCK, WRITE_LOCK]);
};

type QueuedClock = Awaited<ReturnType<typeof queueOtherTabsClock>>;

const startLaneWithPendingClock = (
  { initial, starting, storage }: QueuedClock,
  weather: "calm" | "heavy_inclement",
) => {
  if (weather === "heavy_inclement") {
    starting.userState.setWeather(weather);
  }
  const started = starting.userState.startSyncLane(
    { kind: "computer" },
    {
      completed: { mineFloor: 10 },
      day: unreadableDay,
      metadata: firstFarm,
      playtime: 1000,
    },
  );

  expect(starting.userState.state.worldState).toStrictEqual({ season: "spring", weather });
  expect(storage.getItem(PROGRESS_KEY)).toBe(initial);

  return started;
};

const watchOtherTabsClockWrite = (
  { starting, storage }: QueuedClock,
  { deliverEvent, writtenWeather }: { deliverEvent: boolean; writtenWeather: string },
) => {
  const setItem = storage.setItem.bind(storage);
  vi.spyOn(storage, "setItem").mockImplementationOnce((key, value) => {
    setItem(key, value);

    expect(key).toBe(PROGRESS_KEY);
    expect(JSON.parse(value)).toMatchObject({
      worldState: { season: "fall", weather: writtenWeather },
    });

    if (deliverEvent) {
      starting.tabWindow.dispatch("storage", { key, newValue: value });
    }
  });
};

const expectReconciledClock = async ({ starting, storage }: QueuedClock, weather: string) => {
  const clock = { season: "fall", weather };

  expect(starting.userState.state.worldState).toStrictEqual(clock);
  expect(readStored(storage, PROGRESS_KEY)).toMatchObject({
    local: { syncLane: { kind: "computer" } },
    progress: { mineFloor: 10, renown: 0 },
    worldState: clock,
  });

  const reloaded = await openTab();

  expect(reloaded.userState.state.worldState).toStrictEqual(clock);
};

describe("household edits & synchronized writes", () => {
  beforeEach(setUp);

  afterEach(tearDown);

  it("keeps a later household edit atomic when a concurrent tab also changes spouses", async () => {
    const { release, storage, tab } = await openBlockedTab();
    void tab.userState.mergeFromSave({ mineFloor: 10 });
    tab.userState.setVillagerRelationship("adeline" as VillagerId, "married");
    marryBalorInAnotherTab(storage);
    await releaseAndSettle(release, tab.PERSIST_DEBOUNCE_MS);
    const relationships = tab.userState.state.progress.villagerRelationships;

    expect(relationships["adeline" as VillagerId]).toBe("married");
    expect(relationships["balor" as VillagerId]).not.toBe("married");
    expect(Object.values(relationships).filter((value) => value === "married")).toHaveLength(1);
    expect(readStored(storage, PROGRESS_KEY)).toMatchObject({
      progress: { mineFloor: 10, villagerRelationships: { adeline: "married" } },
    });
  });

  it.each([
    {
      deliverEvent: false,
      finalWeather: "inclement",
      startingWeather: "calm",
      writtenWeather: "inclement",
    },
    {
      deliverEvent: true,
      finalWeather: "inclement",
      startingWeather: "calm",
      writtenWeather: "inclement",
    },
    {
      deliverEvent: true,
      finalWeather: "heavy_inclement",
      startingWeather: "heavy_inclement",
      writtenWeather: "calm",
    },
  ] as const)(
    "reconciles the clock under the lane start lock ($startingWeather, $deliverEvent)",
    async (scenario) => {
      const queued = await queueOtherTabsClock(scenario.writtenWeather);
      const started = startLaneWithPendingClock(queued, scenario.startingWeather);
      watchOtherTabsClockWrite(queued, scenario);
      await releaseAndSettle(queued.release, queued.starting.PERSIST_DEBOUNCE_MS);

      await expect(started).resolves.toBe(true);

      await expectReconciledClock(queued, scenario.finalWeather);
    },
  );
});

const setFallWeatherAndSave = async (other: StoreModule) => {
  other.userState.setSeason("fall");
  other.userState.setWeather("inclement");
  await settle(other.PERSIST_DEBOUNCE_MS);
};

const writeWeatherWithoutStorageEvent = async () => {
  const { locks } = sharedLocks();
  const storage = memoryStorage({ [PROGRESS_KEY]: buildState(1) });
  const importing = await openWithStorage(storage, locks);
  await settle(importing.PERSIST_DEBOUNCE_MS);
  const other = await openTab();
  await setFallWeatherAndSave(other);

  expect(readStored(storage, PROGRESS_KEY)).toMatchObject({
    worldState: { season: "fall", weather: "inclement" },
  });
  // The importing tab never receives the other tab's storage event.
  expect(importing.userState.state.worldState).toStrictEqual({
    season: "spring",
    weather: "calm",
  });

  return importing;
};

const notifyLossOfStoredClock = async (newValue: null | string) => {
  const { locks } = sharedLocks();
  const original = { season: "fall", weather: "inclement" };
  const storage = memoryStorage({ [PROGRESS_KEY]: buildState(1, { worldState: original }) });
  const tab = await openWithStorage(storage, locks);
  if (newValue === null) {
    storage.removeItem(PROGRESS_KEY);
  } else {
    storage.setItem(PROGRESS_KEY, newValue);
  }
  tab.tabWindow.dispatch("storage", { key: PROGRESS_KEY, newValue });

  expect(tab.userState.state.worldState).toStrictEqual(original);

  return { storage, tab };
};

const openTabWithFutureAlmanac = async () => {
  const original = JSON.parse(buildState(1)) as { progress: { almanac: string[] } };
  original.progress.almanac = ["future-item"];
  const storage = memoryStorage({ [PROGRESS_KEY]: JSON.stringify(original) });
  const { locks } = sharedLocks();
  const tab = await openWithStorage(storage, locks);
  return { storage, tab };
};

describe("clock & weather during concurrent imports", () => {
  beforeEach(setUp);

  afterEach(tearDown);

  it.each([
    { options: {}, season: "fall" },
    { options: { day: { season: "spring" as const, weather: undefined } }, season: "spring" },
  ])(
    "keeps the stored weather when the save leaves it unreadable (expected season: $season)",
    async ({ options, season }) => {
      const importing = await writeWeatherWithoutStorageEvent();

      const pending = importing.userState.mergeFromSave({ mineFloor: 10 }, options);
      await settle(importing.PERSIST_DEBOUNCE_MS);

      await expect(pending).resolves.toMatchObject({ kind: "applied" });
      expect(importing.userState.state.worldState).toStrictEqual({ season, weather: "inclement" });

      const reloaded = await openTab();

      expect(reloaded.userState.state.worldState).toStrictEqual({ season, weather: "inclement" });
    },
  );

  it.each([null, "unreadable"])(
    "keeps the stored clock after a %j storage event and a missed write",
    async (newValue) => {
      const { storage, tab } = await notifyLossOfStoredClock(newValue);

      const latest = { season: "summer", weather: "heavy_inclement" };
      storage.setItem(PROGRESS_KEY, buildState(5, { worldState: latest }));
      const pending = tab.userState.mergeFromSave({ mineFloor: 10 });
      await settle(tab.PERSIST_DEBOUNCE_MS);

      await expect(pending).resolves.toMatchObject({ kind: "applied" });
      expect(tab.userState.state.worldState).toStrictEqual(latest);
      expect(readStored(storage, PROGRESS_KEY)).toMatchObject({
        worldState: latest,
      });
    },
  );

  it("merges an unsaved clock edit & retained entries with another tab's write", async () => {
    const { storage, tab } = await openTabWithFutureAlmanac();
    tab.userState.setWeather("inclement");
    const other = buildState(5, { worldState: { season: "fall", weather: "heavy_inclement" } });
    storage.setItem(PROGRESS_KEY, other);
    const pending = tab.userState.mergeFromSave({ mineFloor: 10 });
    await settle(tab.PERSIST_DEBOUNCE_MS);

    await expect(pending).resolves.toMatchObject({ kind: "applied" });
    expect(readStored(storage, PROGRESS_KEY)).toMatchObject({
      progress: { almanac: ["future-item"], mineFloor: 10, renown: 5 },
      worldState: { season: "fall", weather: "inclement" },
    });
    expect(tab.userState.state.worldState).toStrictEqual({ season: "fall", weather: "inclement" });
  });
});

const writeFallClockFromOtherTab = (
  storage: Storage,
  tab: Awaited<ReturnType<typeof openTab>>,
  delivered: boolean,
) => {
  const other = buildState(5, { worldState: { season: "fall", weather: "heavy_inclement" } });
  storage.setItem(PROGRESS_KEY, other);
  dispatchWriteIfDelivered(tab, other, delivered);
};

const expectRebasedClockAfterReload = async (tab: StoreModule) => {
  await settle(tab.PERSIST_DEBOUNCE_MS);
  const reloaded = await openTab();

  expect(reloaded.userState.state.worldState).toStrictEqual({
    season: "fall",
    weather: "inclement",
  });
};

const seedProgressBeforeImport = (tab: StoreModule) => {
  tab.userState.toggleMuseumItem("turnip" as ItemId);
  tab.userState.setRenown(8);
  tab.userState.setVillagerRelationship("adeline" as VillagerId, "platonic");
};

const removeProgressWhileImportWaits = (tab: StoreModule) => {
  tab.userState.toggleMuseumItem("turnip" as ItemId);
  tab.userState.setRenown(7);
  tab.userState.setVillagerRelationship("adeline" as VillagerId, "undecided");
};

const writeConcurrentFutureMuseumEntry = (storage: Storage) => {
  const other = JSON.parse(buildState(5)) as { progress: { museum: string[] } };
  other.progress.museum = ["future-item"];
  storage.setItem(PROGRESS_KEY, JSON.stringify(other));
};

describe("queued clock & progress edits", () => {
  beforeEach(setUp);

  afterEach(tearDown);

  it.each([false, true])(
    "rebases a clock edit while the import waits (storage event: %s)",
    async (storageEvent) => {
      const { release, storage, tab } = await openBlockedTab();
      const pending = tab.userState.mergeFromSave({ mineFloor: 10 });
      writeFallClockFromOtherTab(storage, tab, storageEvent);
      tab.userState.setWeather("inclement");
      await releaseAndAdvance(release);

      await expect(pending).resolves.toMatchObject({ kind: "applied" });
      expect(readStored(storage, PROGRESS_KEY)).toMatchObject({
        worldState: { season: "fall", weather: "heavy_inclement" },
      });
      expect(tab.userState.state.worldState).toStrictEqual({
        season: "fall",
        weather: "inclement",
      });

      await expectRebasedClockAfterReload(tab);
    },
  );

  it("keeps a pending weather edit if a later season edit makes it valid", async () => {
    const { release, storage, tab } = await openBlockedTab();
    tab.userState.setWeather("special");
    const pending = tab.userState.mergeFromSave({ mineFloor: 10 });
    const other = buildState(5, { worldState: { season: "summer", weather: "heavy_inclement" } });
    storage.setItem(PROGRESS_KEY, other);
    tab.userState.setSeason("fall");
    await releaseAndAdvance(release);

    await expect(pending).resolves.toMatchObject({ kind: "applied" });
    expect(readStored(storage, PROGRESS_KEY)).toMatchObject({
      worldState: { season: "summer", weather: "calm" },
    });
    expect(tab.userState.state.worldState).toStrictEqual({ season: "fall", weather: "special" });
  });

  it("rebases later removals, decreases, & record deletions onto a queued import", async () => {
    const { locks, storage, tab } = await openLockedTab();
    seedProgressBeforeImport(tab);
    const release = await holdWriteLock(locks);
    void tab.userState.mergeFromSave({ mineFloor: 10 });
    removeProgressWhileImportWaits(tab);
    writeConcurrentFutureMuseumEntry(storage);
    await releaseAndSettle(release, tab.PERSIST_DEBOUNCE_MS);

    expect(readStored(storage, PROGRESS_KEY)).toMatchObject({
      progress: { mineFloor: 10, museum: ["future-item"], renown: 7, villagerRelationships: {} },
    });
    expect({
      renown: tab.userState.state.progress.renown,
      turnip: tab.userState.state.progress.museum.has("turnip" as ItemId),
    }).toStrictEqual({ renown: 7, turnip: false });
    expect(tab.userState.state.progress.villagerRelationships).not.toHaveProperty("adeline");
  });
});

const writeConcurrentHistory = (storage: Storage) => {
  const other = JSON.parse(buildState(12, {}, CURRENT_SERIALIZATION_VERSION)) as {
    progress: Record<string, unknown>;
  };
  other.progress.almanac = ["turnip"];
  other.progress.provenance = {
    "almanac/turnip": { source: "manual" },
    renown: { source: "manual" },
  };
  other.progress.resolutions = { mineFloor: { saveValue: 4 } };
  storage.setItem(PROGRESS_KEY, JSON.stringify(other));
};

const writeOrderedProgress = (
  storage: Storage,
  unordered: { progress: Record<string, unknown> },
) => {
  const ordered = structuredClone(unordered);
  ordered.progress.lastSavePlaytime = 200;
  delete ordered.progress.lastSaveUnordered;
  storage.setItem(PROGRESS_KEY, JSON.stringify(ordered));
};

const openUnorderedSaveAgainstConcurrentOrderedSave = async () => {
  const { locks } = sharedLocks();
  const unordered = JSON.parse(buildState(1, {}, CURRENT_SERIALIZATION_VERSION)) as {
    progress: Record<string, unknown>;
  };
  unordered.progress.lastSavePlaytime = 100;
  unordered.progress.lastSaveUnordered = true;
  const storage = memoryStorage({ [PROGRESS_KEY]: JSON.stringify(unordered) });
  const tab = await openWithStorage(storage, locks);
  writeOrderedProgress(storage, unordered);
  return { storage, tab };
};

describe("history from concurrent imports", () => {
  beforeEach(setUp);

  afterEach(tearDown);

  it("keeps the history another tab stored while merging the importing tab's", async () => {
    const { storage, tab } = await openLockedTab();

    expect(tab.userState.provenanceOf("renown")).toStrictEqual({ source: "unknown" });

    writeConcurrentHistory(storage);

    tab.userState.toggleMuseumItem("turnip" as ItemId);
    void tab.userState.mergeFromSave({ mineFloor: 10 }, { playtime: 50 });
    await settle(tab.PERSIST_DEBOUNCE_MS);

    const history = {
      lastSavePlaytime: 50,
      provenance: {
        "almanac/turnip": { source: "manual" },
        mineFloor: { playtime: 50, source: "save" },
        "museum/turnip": { source: "manual" },
        renown: { source: "manual" },
      },
      resolutions: { mineFloor: { saveValue: 4 } },
    };

    expect(readStored(storage, PROGRESS_KEY)).toMatchObject({
      progress: { ...history, renown: 12 },
    });
    expect(tab.userState.provenanceOf("renown")).toStrictEqual({ source: "manual" });
    expect(tab.userState.resolutionOf("mineFloor")).toStrictEqual({ saveValue: 4 });
  });

  it("keeps an importing tab's unordered save over another tab's ordered one", async () => {
    const { storage, tab } = await openUnorderedSaveAgainstConcurrentOrderedSave();

    const metadata = {
      farmName: "Fern",
      identity: { creationVersion: null, saveNumber: "123" },
      importedAt: 1000,
      playerName: "Ada",
    };
    void tab.userState.mergeFromSave({ mineFloor: 10 }, { metadata });
    await settle(tab.PERSIST_DEBOUNCE_MS);

    expect(readStored(storage, PROGRESS_KEY)).toMatchObject({
      progress: { lastSavePlaytime: 100, lastSaveUnordered: true },
    });

    tab.userState.setRenown(3);

    expect(tab.userState.provenanceOf("renown")).toStrictEqual({ source: "manual" });
  });

  it("leaves a fact's stored provenance alone when an importing tab's save agrees", async () => {
    const { storage, tab } = await openLockedTab();
    const other = JSON.parse(buildState(1, {}, CURRENT_SERIALIZATION_VERSION)) as {
      progress: Record<string, unknown>;
    };
    other.progress.almanac = ["turnip"];
    other.progress.provenance = { "almanac/turnip": { source: "manual" } };
    storage.setItem(PROGRESS_KEY, JSON.stringify(other));

    void tab.userState.mergeFromSave(
      { almanac: new Set(["potato", "turnip"] as ItemId[]) },
      { playtime: 50 },
    );
    await settle(tab.PERSIST_DEBOUNCE_MS);

    expect(readStored(storage, PROGRESS_KEY)).toMatchObject({
      progress: {
        almanac: ["potato", "turnip"],
        provenance: {
          "almanac/potato": { playtime: 50, source: "save" },
          "almanac/turnip": { source: "manual" },
        },
      },
    });
  });
});

const openUnknownFactEditedInAnotherTab = async () => {
  const { locks } = sharedLocks();
  const stored = JSON.parse(buildState(1, {}, CURRENT_SERIALIZATION_VERSION)) as {
    progress: Record<string, unknown>;
  };
  stored.progress.almanac = ["turnip"];
  stored.progress.provenance = { "almanac/turnip": { source: "unknown" } };
  const storage = memoryStorage({ [PROGRESS_KEY]: JSON.stringify(stored) });
  const tab = await openWithStorage(storage, locks);
  stored.progress.provenance = { "almanac/turnip": { source: "manual" } };
  storage.setItem(PROGRESS_KEY, JSON.stringify(stored));
  return { storage, tab };
};

const openWithGuessedQuestSource = async () => {
  const { locks } = sharedLocks();
  const stored = JSON.parse(buildState(1, {}, CURRENT_SERIALIZATION_VERSION)) as {
    progress: Record<string, unknown>;
  };
  const quest = "bell_berry_bakewell_tart_challenge" as QuestId;
  const key = `questStates/${quest}`;
  stored.progress.questStates = { [quest]: "completed" };
  stored.progress.provenance = {
    [key]: { obtainedSource: "unknown", playtime: 40, source: "save" },
  };
  const storage = memoryStorage({ [PROGRESS_KEY]: JSON.stringify(stored) });
  const tab = await openWithStorage(storage, locks);
  return { key, quest, storage, tab };
};

const openFactRaisedInAnotherTab = async (source: "inferred" | "unknown") => {
  const { locks } = sharedLocks();
  const stored = JSON.parse(buildState(1, {}, CURRENT_SERIALIZATION_VERSION)) as {
    progress: Record<string, unknown>;
  };
  stored.progress.mineFloor = 3;
  stored.progress.provenance = { mineFloor: { source } };
  const storage = memoryStorage({ [PROGRESS_KEY]: JSON.stringify(stored) });
  const tab = await openWithStorage(storage, locks);
  stored.progress.mineFloor = 5;
  storage.setItem(PROGRESS_KEY, JSON.stringify(stored));
  return { storage, tab };
};

describe("provenance from agreeing imports", () => {
  beforeEach(setUp);

  afterEach(tearDown);

  it("stores the promotion when an importing tab's save agrees with an unknown fact", async () => {
    const { locks } = sharedLocks();
    const stored = JSON.parse(buildState(1, {}, CURRENT_SERIALIZATION_VERSION)) as {
      progress: Record<string, unknown>;
    };
    stored.progress.almanac = ["turnip"];
    stored.progress.provenance = { "almanac/turnip": { source: "unknown" } };
    const storage = memoryStorage({ [PROGRESS_KEY]: JSON.stringify(stored) });
    const tab = await openWithStorage(storage, locks);

    void tab.userState.mergeFromSave(
      { almanac: new Set(["turnip"] as ItemId[]) },
      { playtime: 50 },
    );
    await settle(tab.PERSIST_DEBOUNCE_MS);

    expect(readStored(storage, PROGRESS_KEY)).toMatchObject({
      progress: { provenance: { "almanac/turnip": { playtime: 50, source: "save" } } },
    });
    expect(tab.userState.provenanceOf("almanac/turnip")).toStrictEqual({
      playtime: 50,
      source: "save",
    });
  });

  it("keeps another tab's manual edit over a promotion the importing tab made", async () => {
    const { storage, tab } = await openUnknownFactEditedInAnotherTab();

    void tab.userState.mergeFromSave(
      { almanac: new Set(["turnip"] as ItemId[]) },
      { playtime: 50 },
    );
    await settle(tab.PERSIST_DEBOUNCE_MS);

    expect(readStored(storage, PROGRESS_KEY)).toMatchObject({
      progress: { provenance: { "almanac/turnip": { source: "manual" } } },
    });
  });

  it("stores a guessed slash's replacement when an importing tab's save agrees", async () => {
    const { key, quest, storage, tab } = await openWithGuessedQuestSource();

    void tab.userState.mergeFromSave({ questStates: { [quest]: "completed" } }, { playtime: 50 });
    await settle(tab.PERSIST_DEBOUNCE_MS);

    const written = readStored(storage, PROGRESS_KEY) as {
      progress: { provenance: Record<string, unknown> };
    };

    expect(written.progress.provenance[key]).toStrictEqual({ playtime: 40, source: "save" });
  });

  it.each(["inferred", "unknown"] as const)(
    "doesn't stamp a %s fact's promotion on a value another tab raised",
    async (source) => {
      const { storage, tab } = await openFactRaisedInAnotherTab(source);

      void tab.userState.mergeFromSave({ mineFloor: 3 }, { playtime: 50 });
      await settle(tab.PERSIST_DEBOUNCE_MS);

      expect(readStored(storage, PROGRESS_KEY)).toMatchObject({
        progress: { mineFloor: 5, provenance: { mineFloor: { source } } },
      });
    },
  );
});

const writeConcurrentMuseumHistory = (storage: Storage) => {
  const other = JSON.parse(buildState(5, {}, CURRENT_SERIALIZATION_VERSION)) as {
    progress: Record<string, unknown>;
  };
  other.progress.museum = ["turnip"];
  other.progress.provenance = { "museum/turnip": { source: "manual" } };
  storage.setItem(PROGRESS_KEY, JSON.stringify(other));
};

const openRecordingTab = async () => {
  const { locks, state } = sharedLocks();
  const { storage, writes } = recordingStorage({ [PROGRESS_KEY]: buildState(1) }, state);
  const tab = await openWithStorage(storage, locks);
  return { locks, state, storage, tab, writes };
};

const flushRenownOnPageHide = async (tab: Awaited<ReturnType<typeof openTab>>, renown: number) => {
  tab.userState.setRenown(renown);
  await vi.advanceTimersByTimeAsync(0);
  tab.tabWindow.dispatch("pagehide");
};

describe("queued imports & replacements", () => {
  beforeEach(setUp);

  afterEach(tearDown);

  it("merges an import queued behind a reset against the reset, not the old value", async () => {
    const { locks, storage, tab } = await openLockedTab();
    void tab.userState.mergeFromSave({ mineFloor: 10 }, { playtime: 50 });
    await settle(tab.PERSIST_DEBOUNCE_MS);
    const release = await holdWriteLock(locks);

    tab.userState.resetProgress();
    // Re-importing the same save records exactly what the old stored value held.
    void tab.userState.mergeFromSave({ mineFloor: 10 }, { playtime: 50 });
    await releaseAndSettle(release, tab.PERSIST_DEBOUNCE_MS);

    expect(readStored(storage, PROGRESS_KEY)).toMatchObject({
      progress: {
        lastSavePlaytime: 50,
        mineFloor: 10,
        provenance: { mineFloor: { playtime: 50, source: "save" } },
      },
    });
    expect(tab.userState.provenanceOf("mineFloor")).toStrictEqual({ playtime: 50, source: "save" });
  });

  it("rebases the history of edits made after a queued import", async () => {
    const { locks, storage, tab } = await openLockedTab();
    tab.userState.keepMine("renown", 9);
    const release = await holdWriteLock(locks);
    void tab.userState.mergeFromSave({ mineFloor: 10 }, { playtime: 50 });
    tab.userState.setRenown(7);
    writeConcurrentMuseumHistory(storage);
    await releaseAndSettle(release, tab.PERSIST_DEBOUNCE_MS);

    const stored = readStored(storage, PROGRESS_KEY) as {
      progress: Record<string, unknown>;
    };

    expect(stored.progress).toMatchObject({
      lastSavePlaytime: 50,
      provenance: {
        mineFloor: { playtime: 50, source: "save" },
        "museum/turnip": { source: "manual" },
        renown: { playtime: 50, source: "manual" },
      },
      renown: 7,
      // The manual edit of renown cleared its “keep mine”.
      resolutions: {},
    });
    expect(tab.userState.provenanceOf("museum/turnip")).toStrictEqual({ source: "manual" });
  });

  it("writes multiple confirmed replacements in order without reverting memory", async () => {
    const { locks } = sharedLocks();
    const { storage, writes } = recordingStorage({ [PROGRESS_KEY]: buildState(1) });
    const tab = await openWithStorage(storage, locks);
    const release = await holdWriteLock(locks);
    tab.userState.restoreBackup(buildState(20));
    tab.userState.resetProgress();
    await releaseAndSettle(release, tab.PERSIST_DEBOUNCE_MS);

    expect(writes.map(({ value }) => storedRenownOf(value))).toStrictEqual([20, 0]);
    expect(tab.userState.state.progress.renown).toBe(0);
  });

  it("writes every progress change while holding the progress Web Lock", async () => {
    const { state, tab, writes } = await openRecordingTab();
    tab.userState.setRenown(4);
    await settle(tab.PERSIST_DEBOUNCE_MS);
    tab.userState.resetProgress();
    await settle(0);

    expect(tab.userState.restoreBackup(buildState(9))).toStrictEqual({ ok: true });

    await settle(0);

    expect(writes.map(({ value }) => storedRenownOf(value))).toStrictEqual([4, 0, 9]);
    expect(writes.every(({ held }) => held)).toBe(true);
    expect(new Set(state.requests)).toStrictEqual(new Set([WRITE_LOCK]));
  });
});

const expectRenownOnReload = async (renown: number) => {
  const reloaded = await openTab();

  expect(reloaded.userState.state.progress.renown).toBe(renown);
};

const queueRestoreBehindAutoSave = async () => {
  const snapshot = await openRecordingTab();
  const { locks, state, tab, writes } = snapshot;
  const release = await holdWriteLock(locks);
  tab.userState.setRenown(5);
  // Let the debounce expire while a different operation holds the lock.
  await vi.advanceTimersByTimeAsync(tab.PERSIST_DEBOUNCE_MS);
  confirmQueuedRestore(tab, state, writes);
  return { ...snapshot, release };
};

const confirmQueuedRestore = (
  tab: StoreModule,
  state: { requests: string[] },
  writes: ReturnType<typeof recordingStorage>["writes"],
) => {
  expect(state.requests).toStrictEqual([WRITE_LOCK, WRITE_LOCK]);
  expect(tab.userState.restoreBackup(buildState(20))).toStrictEqual({ ok: true });
  expect(state.requests).toStrictEqual([WRITE_LOCK, WRITE_LOCK, WRITE_LOCK]);
  expect(writes).toStrictEqual([]);
  expect(tab.userState.state.progress.renown).toBe(20);
};

describe("stale tabs & pending saves", () => {
  beforeEach(setUp);

  afterEach(tearDown);

  it("doesn't let a stale tab's auto-save overwrite another tab's confirmed write", async () => {
    const { storage, tab: stale, writes } = await openRecordingTab();
    const confirming = await openTab();

    // The stale tab's edit is pending when the other tab confirms a restore; its storage event
    // never arrives (as for a page in the back/forward cache), so only the locked re-read protects
    // the confirmed value.
    stale.userState.setRenown(5);
    await vi.advanceTimersByTimeAsync(0);

    expect(confirming.userState.restoreBackup(buildState(20))).toStrictEqual({ ok: true });

    await settle(stale.PERSIST_DEBOUNCE_MS);

    expect(storedRenown(storage)).toBe(20);
    expect(writes.map(({ value }) => storedRenownOf(value))).toStrictEqual([20]);
    expect(stale.userState.state.progress.renown).toBe(20);

    await expectRenownOnReload(20);
  });

  it("lets a restore win over the same tab's pending auto-save", async () => {
    const { release, storage, tab, writes } = await queueRestoreBehindAutoSave();

    // A later edit must follow the captured restore, never leak through the superseded write.
    tab.userState.setRenown(21);
    await releaseAndSettle(release, tab.PERSIST_DEBOUNCE_MS);

    expect(writes.map(({ value }) => storedRenownOf(value))).toStrictEqual([20, 21]);
    expect(storedRenown(storage)).toBe(21);
    expect(tab.userState.state.progress.renown).toBe(21);

    const reloaded = await openTab();

    expect(reloaded.userState.state.progress.renown).toBe(21);
  });

  it("refuses to replace a newer build's data that another tab wrote meanwhile", async () => {
    const { storage, tab } = await openRecordingTab();
    const newer = buildState(30, {}, NEWER_VERSION);
    storage.setItem(PROGRESS_KEY, newer);

    expect(tab.userState.restoreBackup(buildState(20))).toStrictEqual({ ok: true });

    await settle(0);

    expect(storage.getItem(PROGRESS_KEY)).toBe(newer);
    expect(tab.userState.persistenceFailureKind).toBe("newer-data");
  });

  it("keeps the pagehide flush synchronous & compare-before-write", async () => {
    const { storage, tab, writes } = await openRecordingTab();
    await flushRenownOnPageHide(tab, 6);

    expect(storedRenown(storage)).toBe(6);
    expect(writes).toStrictEqual([{ held: false, value: storage.getItem(PROGRESS_KEY) }]);

    // Another tab writes; a later flush adopts its value rather than writing over it.
    const other = buildState(40);
    storage.setItem(PROGRESS_KEY, other);
    await flushRenownOnPageHide(tab, 7);

    expect(storage.getItem(PROGRESS_KEY)).toBe(other);
    expect(tab.userState.state.progress.renown).toBe(40);
  });

  it("still writes when the lock can't be taken", async () => {
    const { storage } = recordingStorage({ [PROGRESS_KEY]: buildState(1) });
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("navigator", {
      locks: { request: () => Promise.reject(new DOMException("Denied", "SecurityError")) },
    });

    const tab = await openTab();
    tab.userState.setRenown(3);
    await settle(tab.PERSIST_DEBOUNCE_MS);

    expect(storedRenown(storage)).toBe(3);
  });
});

const TURNIP = "turnip" as ItemId;

const queueManualChoice = async () => {
  const { locks } = sharedLocks();
  const storage = memoryStorage({});
  const tab = await openWithStorage(storage, locks);
  tab.userState.toggleAlmanacItem(TURNIP);

  expect(tab.userState.trackingLaneNeeded).toBe(true);

  const release = await holdWriteLock(locks);
  const chosen = tab.userState.startTrackingByHand();

  expect(tab.userState.trackingLaneNeeded).toBe(false);
  expect(storage.getItem(PROGRESS_KEY)).toBeNull();

  return { chosen, release, storage, tab };
};

describe("this device's local section", () => {
  beforeEach(setUp);

  afterEach(tearDown);

  it.each([
    { action: "resetProgress", items: [], kept: false, lane: undefined },
    { action: "resetAll", items: [], kept: false, lane: undefined },
    // The dialog sends this close notification when a choice closes it automatically.
    { action: "cancelLaneChoice", items: [TURNIP], kept: true, lane: "manual" },
  ] as const)(
    "settles a queued manual choice followed by $action",
    async ({ action, items, kept, lane }) => {
      const { chosen, release, storage, tab } = await queueManualChoice();
      tab.userState[action]();
      await releaseAndSettle(release, tab.PERSIST_DEBOUNCE_MS);

      await expect(chosen).resolves.toBe(kept);
      expect(tab.userState.state.progress.almanac.has(TURNIP)).toBe(kept);
      expect(readStored(storage, PROGRESS_KEY)).toMatchObject({ progress: { almanac: items } });

      const fresh = await openTab();

      expect(fresh.userState.state.progress.almanac.has(TURNIP)).toBe(kept);
      expect(fresh.userState.trackingLane).toBe(lane);
    },
  );

  const local = {
    farmSwitchBackup: { note: "progress before switching farms" },
    syncReceipt: { counter: 3600, hash: "h".repeat(43) },
  };

  it("is written back with progress but never exported", async () => {
    const { storage } = recordingStorage({ [PROGRESS_KEY]: buildState(1, { local }) });
    vi.stubGlobal("localStorage", storage);

    const tab = await openTab();
    tab.userState.setRenown(2);
    await settle(tab.PERSIST_DEBOUNCE_MS);

    expect(readStored(storage, PROGRESS_KEY)).toMatchObject({ local });
    expect(JSON.parse(tab.userState.exportBackup())).not.toHaveProperty("local");
  });

  it("is left out of a newer build's verbatim export", async () => {
    const newer = buildState(8, { local }, NEWER_VERSION);
    const { storage } = recordingStorage({ [PROGRESS_KEY]: newer });
    vi.stubGlobal("localStorage", storage);

    const tab = await openTab();
    const exported = JSON.parse(tab.userState.exportBackup()) as Record<string, unknown>;

    expect(exported).not.toHaveProperty("local");

    const { local: _local, ...withoutLocal } = JSON.parse(newer) as Record<string, unknown>;

    expect(exported).toStrictEqual(withoutLocal);
  });

  it("survives a restore, which never brings a backup's own section in", async () => {
    const { storage } = recordingStorage({ [PROGRESS_KEY]: buildState(1, { local }) });
    vi.stubGlobal("localStorage", storage);

    const tab = await openTab();
    const foreign = buildState(12, {
      local: { syncReceipt: { counter: 1, hash: "h".repeat(43) } },
    });

    expect(tab.userState.restoreBackup(foreign)).toStrictEqual({ ok: true });

    await settle(0);

    const stored = readStored(storage, PROGRESS_KEY) as Record<string, unknown>;

    expect(stored).toMatchObject({ local, progress: { renown: 12 } });
    expect(JSON.parse(tab.userState.exportBackup())).not.toHaveProperty("local");
  });

  it("is kept by a progress reset, all but the receipt, & cleared by a full reset", async () => {
    const { storage } = recordingStorage({ [PROGRESS_KEY]: buildState(1, { local }) });
    vi.stubGlobal("localStorage", storage);

    const tab = await openTab();
    tab.userState.resetProgress();
    await settle(0);

    // The receipt goes, so the latest save file applies again (docs/sync.md § Following).
    expect(readStored(storage, PROGRESS_KEY)).toMatchObject({
      local: { farmSwitchBackup: local.farmSwitchBackup },
    });
    expect(readStored(storage, PROGRESS_KEY)).not.toHaveProperty("local.syncReceipt");

    tab.userState.resetAll();
    await settle(0);

    expect(readStored(storage, PROGRESS_KEY)).not.toHaveProperty("local");
  });
});

const storedRenownOf = (json: string): number =>
  (JSON.parse(json) as { progress: { renown: number } }).progress.renown;
