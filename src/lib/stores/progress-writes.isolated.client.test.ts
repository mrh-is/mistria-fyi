import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { userState } from "#lib/stores/user-state.svelte.js";
import { memoryStorage } from "#lib/test-utils/memory-storage.js";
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
        await previous;
        await nextTask();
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

const setUp = () => {
  vi.useFakeTimers();
};

const tearDown = () => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
};

describe("serialized progress writes", () => {
  beforeEach(setUp);

  afterEach(tearDown);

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

  it.each([
    { different: true, path: "manual import" },
    { different: true, path: "sync lane start" },
    { different: false, path: "manual import" },
    { different: false, path: "sync lane start" },
  ])(
    "retains the day on $path only for the same farm (different=$different)",
    async ({ different, path }) => {
      const worldState = { day: 17, season: "spring", weather: "inclement" };
      const initial = buildState(
        1,
        { lastImport: firstFarm, worldState },
        CURRENT_SERIALIZATION_VERSION,
      );
      const storage = memoryStorage({ [PROGRESS_KEY]: initial });
      vi.stubGlobal("localStorage", storage);
      vi.stubGlobal("navigator", {});
      const { userState } = await openTab();

      expect(userState.state.worldState).toStrictEqual(worldState);

      const day = { season: undefined, weather: undefined };
      const metadata = different ? secondFarm : firstFarm;

      let applied: boolean;
      let asked = false;
      if (path === "manual import") {
        const outcome = await userState.mergeFromSave({ mineFloor: 10 }, { day, metadata });
        asked = outcome.kind === "ask";
        const result =
          outcome.kind === "ask"
            ? await userState.mergeFromSave(
                { mineFloor: 10 },
                { confirmedFarm: outcome.farm, day, metadata },
              )
            : outcome;
        applied = result.kind === "applied";
      } else {
        applied = await userState.startSyncLane(
          { kind: "computer" },
          { completed: {}, day, metadata, playtime: 1000 },
        );
      }

      expect(asked).toBe(path === "manual import" && different);
      expect(applied).toBe(true);

      const expected = different ? { season: "spring", weather: "inclement" } : worldState;

      expect(userState.state.worldState).toStrictEqual(expected);

      const reloaded = await openTab();

      expect(reloaded.userState.state.worldState).toStrictEqual(expected);
    },
  );

  it("waits for a decision before merging another farm's save", async () => {
    const initial = buildState(1, { lastImport: firstFarm }, CURRENT_SERIALIZATION_VERSION);
    const storage = memoryStorage({ [PROGRESS_KEY]: initial });
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("navigator", {});
    const { userState } = await openTab();
    const before = userState.exportBackup();
    const outcome = await userState.mergeFromSave({ mineFloor: 10 }, { metadata: secondFarm });
    if (outcome.kind !== "ask") {
      throw new Error(`Import returned ${outcome.kind}`);
    }

    expect(userState.exportBackup()).toBe(before);
    expect(storage.getItem(PROGRESS_KEY)).toBe(initial);

    const thirdFarm = { ...firstFarm, identity: { creationVersion: null, saveNumber: "789" } };
    const other = buildState(12, { lastImport: thirdFarm }, CURRENT_SERIALIZATION_VERSION);
    storage.setItem(PROGRESS_KEY, other);
    const stale = await userState.mergeFromSave(
      { mineFloor: 10 },
      { confirmedFarm: outcome.farm, metadata: secondFarm },
    );
    if (stale.kind !== "ask") {
      throw new Error(`Import returned ${stale.kind}`);
    }

    expect(stale.farm).not.toBe(outcome.farm);
    expect(storage.getItem(PROGRESS_KEY)).toBe(other);
    expect(userState.exportBackup()).toBe(before);

    const applied = await userState.mergeFromSave(
      { mineFloor: 10 },
      { confirmedFarm: stale.farm, metadata: secondFarm },
    );

    expect(applied.kind).toBe("applied");

    const reloaded = await openTab();

    expect(reloaded.userState.state.progress).toMatchObject({ mineFloor: 10, renown: 12 });
    expect(reloaded.userState.state.lastImport).toStrictEqual(secondFarm);
    await expect(
      reloaded.userState.mergeFromSave({}, { metadata: firstFarm }),
    ).resolves.toMatchObject({ kind: "ask" });
  });

  it("refuses an import when a sync lane starts while the import waits for the lock", async () => {
    const { locks } = sharedLocks();
    const storage = memoryStorage({ [PROGRESS_KEY]: buildState(1) });
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("navigator", { locks });
    const tab = await openTab();
    const gate = Promise.withResolvers<undefined>();
    const held = locks.request(WRITE_LOCK, () => gate.promise);
    await vi.advanceTimersByTimeAsync(1);
    const before = tab.userState.exportBackup();
    const pending = tab.userState.mergeFromSave({ mineFloor: 10 }, { metadata: firstFarm });
    const synced = buildState(
      12,
      { local: { syncLane: { kind: "computer" } } },
      CURRENT_SERIALIZATION_VERSION,
    );
    storage.setItem(PROGRESS_KEY, synced);
    gate.resolve(undefined);
    await held;
    await vi.advanceTimersByTimeAsync(1);

    await expect(pending).resolves.toStrictEqual({ kind: "sync-active" });
    expect(tab.userState.exportBackup()).toBe(before);
    expect(storage.getItem(PROGRESS_KEY)).toBe(synced);

    const reloaded = await openTab();

    expect(reloaded.userState.state.progress).toMatchObject({ mineFloor: 0, renown: 12 });
    expect(reloaded.userState.syncLane).toStrictEqual({ kind: "computer" });
  });

  it("persists captured import metadata with the locked merge and hydrates it", async () => {
    const { locks } = sharedLocks();
    const storage = memoryStorage({ [PROGRESS_KEY]: buildState(1) });
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("navigator", { locks });
    const tab = await openTab();
    const gate = Promise.withResolvers<undefined>();
    const held = locks.request(WRITE_LOCK, () => gate.promise);
    await vi.advanceTimersByTimeAsync(1);
    const metadata = {
      farmName: "Fern",
      identity: { creationVersion: null, saveNumber: "123" },
      importedAt: 1000,
      playerName: "Ada",
    };
    void tab.userState.mergeFromSave({ mineFloor: 10 }, { metadata });
    metadata.farmName = "Mutated after confirmation";
    storage.setItem(PROGRESS_KEY, buildState(12));
    gate.resolve(undefined);
    await held;
    await settle(tab.PERSIST_DEBOUNCE_MS);
    const loaded = await openTab();

    expect(loaded.userState.state.lastImport).toMatchObject({
      farmName: "Fern",
      identity: { saveNumber: "123" },
      importedAt: 1000,
    });
    expect(loaded.userState.state.progress.renown).toBe(12);
    expect(loaded.userState.state.progress.mineFloor).toBe(10);
  });

  it("keeps a concurrent manual import's metadata during a progress-only merge", async () => {
    const { locks } = sharedLocks();
    const storage = memoryStorage({ [PROGRESS_KEY]: buildState(1) });
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("navigator", { locks });
    const tab = await openTab();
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
    expect(JSON.parse(storage.getItem(PROGRESS_KEY) ?? "null")).toHaveProperty(
      "lastImport",
      metadata,
    );
  });

  it.each(["locks", "no locks", "rejected locks"])(
    "keeps another tab’s progress when importing with %s",
    async (mode) => {
      const { locks } = sharedLocks();
      let manager: object | undefined = locks;
      if (mode === "no locks") {
        manager = undefined;
      }
      if (mode === "rejected locks") {
        manager = { request: () => Promise.reject(new DOMException("Denied", "SecurityError")) };
      }
      vi.stubGlobal("navigator", { locks: manager });
      const storage = memoryStorage({ [PROGRESS_KEY]: buildState(1) });
      vi.stubGlobal("localStorage", storage);
      const tab = await openTab();
      const other = JSON.parse(buildState(12)) as { progress: { almanac: string[] } };
      other.progress.almanac = ["turnip"];
      storage.setItem(PROGRESS_KEY, JSON.stringify(other));
      tab.userState.toggleMuseumItem("turnip" as ItemId);
      void tab.userState.mergeFromSave({ mineFloor: 10 });
      await settle(tab.PERSIST_DEBOUNCE_MS);

      expect(JSON.parse(storage.getItem(PROGRESS_KEY) ?? "null")).toMatchObject({
        progress: { almanac: ["turnip"], mineFloor: 10, museum: ["turnip"], renown: 12 },
      });
      expect(tab.userState.state.progress.renown).toBe(12);
    },
  );

  it.each([false, true])(
    "keeps a captured restore behind a queued auto-save (storage event: %s)",
    async (storageEvent) => {
      const { locks, state } = sharedLocks();
      const { storage, writes } = recordingStorage({ [PROGRESS_KEY]: buildState(1) }, state);
      vi.stubGlobal("localStorage", storage);
      vi.stubGlobal("navigator", { locks });
      const tab = await openTab();
      const gate = Promise.withResolvers<undefined>();
      const held = locks.request(WRITE_LOCK, () => gate.promise);
      await vi.advanceTimersByTimeAsync(1);
      tab.userState.setRenown(5);
      await vi.advanceTimersByTimeAsync(tab.PERSIST_DEBOUNCE_MS);

      expect(state.requests).toHaveLength(2);

      const other = buildState(12);
      storage.setItem(PROGRESS_KEY, other);

      expect(tab.userState.restoreBackup(buildState(20))).toStrictEqual({ ok: true });

      // A storage event can also replace memory while the restore waits for the lock.
      if (storageEvent) {
        tab.tabWindow.dispatch("storage", { key: PROGRESS_KEY, newValue: other });
      }
      gate.resolve(undefined);
      await held;
      await settle(tab.PERSIST_DEBOUNCE_MS);

      expect(storedRenown(storage)).toBe(20);
      expect(tab.userState.state.progress.renown).toBe(20);
      expect(writes.map(({ value }) => storedRenownOf(value))).toStrictEqual([12, 20]);
    },
  );

  it("captures imports before the caller mutates them & keeps later local edits", async () => {
    const { locks } = sharedLocks();
    const storage = memoryStorage({ [PROGRESS_KEY]: buildState(1) });
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("navigator", { locks });
    const tab = await openTab();
    const gate = Promise.withResolvers<undefined>();
    const held = locks.request(WRITE_LOCK, () => gate.promise);
    await vi.advanceTimersByTimeAsync(1);
    const imported = { mineFloor: 10 };
    void tab.userState.mergeFromSave(imported);
    imported.mineFloor = 99;
    tab.userState.setRenown(8);
    const other = JSON.parse(buildState(5)) as { progress: { almanac: string[] } };
    other.progress.almanac = ["turnip", "future-item"];
    storage.setItem(PROGRESS_KEY, JSON.stringify(other));
    gate.resolve(undefined);
    await held;
    await settle(tab.PERSIST_DEBOUNCE_MS);

    expect(JSON.parse(storage.getItem(PROGRESS_KEY) ?? "null")).toMatchObject({
      progress: { almanac: ["future-item", "turnip"], mineFloor: 10, renown: 8 },
    });
  });

  it("refuses an overlapping import in the same tab and keeps later edits", async () => {
    const { locks } = sharedLocks();
    vi.stubGlobal("localStorage", memoryStorage({ [PROGRESS_KEY]: buildState(1) }));
    vi.stubGlobal("navigator", { locks });
    const tab = await openTab();
    const gate = Promise.withResolvers<undefined>();
    const held = locks.request(WRITE_LOCK, () => gate.promise);
    await vi.advanceTimersByTimeAsync(1);
    const first = tab.userState.mergeFromSave({ mineFloor: 10 }, { metadata: firstFarm });
    const overlapping = tab.userState.mergeFromSave(
      { hasUpperFloor: true },
      { metadata: firstFarm },
    );
    tab.userState.setRenown(7);
    gate.resolve(undefined);
    await held;
    await settle(tab.PERSIST_DEBOUNCE_MS);

    await expect(first).resolves.toMatchObject({ kind: "applied" });
    await expect(overlapping).resolves.toStrictEqual({ kind: "busy" });

    const retry = tab.userState.mergeFromSave({ hasUpperFloor: true }, { metadata: firstFarm });
    await settle(tab.PERSIST_DEBOUNCE_MS);

    await expect(retry).resolves.toMatchObject({ kind: "applied" });

    const reloaded = await openTab();

    expect(reloaded.userState.state.progress).toMatchObject({
      hasUpperFloor: true,
      mineFloor: 10,
      renown: 7,
    });
  });

  it("keeps a later edit when a queued reset lands before an import", async () => {
    const { locks } = sharedLocks();
    const storage = memoryStorage({ [PROGRESS_KEY]: buildState(1) });
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("navigator", { locks });
    const tab = await openTab();
    const gate = Promise.withResolvers<undefined>();
    const held = locks.request(WRITE_LOCK, () => gate.promise);
    await vi.advanceTimersByTimeAsync(1);
    tab.userState.resetProgress();
    const between = Promise.withResolvers<undefined>();
    const beforeImport = locks.request(WRITE_LOCK, () => between.promise);
    const pending = tab.userState.mergeFromSave({ mineFloor: 10 }, { metadata: firstFarm });

    gate.resolve(undefined);
    await held;
    await vi.advanceTimersByTimeAsync(5);

    expect(storedRenown(storage)).toBe(0);

    tab.userState.setRenown(7);
    between.resolve(undefined);
    await beforeImport;
    await settle(tab.PERSIST_DEBOUNCE_MS);

    await expect(pending).resolves.toMatchObject({ kind: "applied" });

    const reloaded = await openTab();

    expect(reloaded.userState.state.progress).toMatchObject({ mineFloor: 10, renown: 7 });
  });

  it("keeps an imported marriage when a later edit marks another villager platonic", async () => {
    const { locks } = sharedLocks();
    vi.stubGlobal("localStorage", memoryStorage({ [PROGRESS_KEY]: buildState(1) }));
    vi.stubGlobal("navigator", { locks });
    const tab = await openTab();
    const gate = Promise.withResolvers<undefined>();
    const held = locks.request(WRITE_LOCK, () => gate.promise);
    await vi.advanceTimersByTimeAsync(1);
    const pending = tab.userState.mergeFromSave({
      villagerRelationships: { ["adeline" as VillagerId]: "married" },
    });
    tab.userState.setVillagerRelationship("balor" as VillagerId, "platonic");
    gate.resolve(undefined);
    await held;
    await settle(tab.PERSIST_DEBOUNCE_MS);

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
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("navigator", { locks });
    const tab = await openTab();
    const gate = Promise.withResolvers<undefined>();
    const held = locks.request(WRITE_LOCK, () => gate.promise);
    await vi.advanceTimersByTimeAsync(1);
    tab.userState.restoreBackup(buildState(20));
    tab.userState.setRenown(21);
    gate.resolve(undefined);
    await held;
    await settle(tab.PERSIST_DEBOUNCE_MS);

    expect(writes.map(({ value }) => storedRenownOf(value))).toStrictEqual([20, 21]);
    expect(tab.userState.state.progress.renown).toBe(21);
  });

  it("keeps a later household edit atomic when a concurrent tab also changes spouses", async () => {
    const { locks } = sharedLocks();
    const storage = memoryStorage({ [PROGRESS_KEY]: buildState(1) });
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("navigator", { locks });
    const tab = await openTab();
    const gate = Promise.withResolvers<undefined>();
    const held = locks.request(WRITE_LOCK, () => gate.promise);
    await vi.advanceTimersByTimeAsync(1);
    void tab.userState.mergeFromSave({ mineFloor: 10 });
    tab.userState.setVillagerRelationship("adeline" as VillagerId, "married");
    const other = JSON.parse(buildState(5)) as {
      progress: { villagerRelationships: Record<string, string> };
    };
    other.progress.villagerRelationships = { balor: "married" };
    storage.setItem(PROGRESS_KEY, JSON.stringify(other));
    gate.resolve(undefined);
    await held;
    await settle(tab.PERSIST_DEBOUNCE_MS);
    const relationships = tab.userState.state.progress.villagerRelationships;

    expect(relationships["adeline" as VillagerId]).toBe("married");
    expect(relationships["balor" as VillagerId]).not.toBe("married");
    expect(Object.values(relationships).filter((value) => value === "married")).toHaveLength(1);
    expect(JSON.parse(storage.getItem(PROGRESS_KEY) ?? "null")).toMatchObject({
      progress: { mineFloor: 10, villagerRelationships: { adeline: "married" } },
    });
  });

  it.each([
    { editWeather: false, storageEvent: false },
    { editWeather: false, storageEvent: true },
    { editWeather: true, storageEvent: true },
  ])(
    "reconciles the clock under the lane start lock ($editWeather, $storageEvent)",
    async ({ editWeather, storageEvent }) => {
      const { locks, state } = sharedLocks();
      const storage = memoryStorage({ [PROGRESS_KEY]: buildState(1) });
      vi.stubGlobal("localStorage", storage);
      vi.stubGlobal("navigator", { locks });
      const starting = await openTab();
      const other = await openTab();
      await settle(other.PERSIST_DEBOUNCE_MS);
      const initial = storage.getItem(PROGRESS_KEY);
      state.requests.length = 0;
      const gate = Promise.withResolvers<undefined>();
      const held = locks.request(WRITE_LOCK, () => gate.promise);
      await vi.advanceTimersByTimeAsync(1);
      other.userState.setSeason("fall");
      if (!editWeather) {
        other.userState.setWeather("inclement");
      }
      await vi.advanceTimersByTimeAsync(other.PERSIST_DEBOUNCE_MS);

      expect(state.requests).toStrictEqual([WRITE_LOCK, WRITE_LOCK]);

      if (editWeather) {
        starting.userState.setWeather("heavy_inclement");
      }
      const started = starting.userState.startSyncLane(
        { kind: "computer" },
        {
          completed: { mineFloor: 10 },
          day: { season: undefined, weather: undefined },
          metadata: firstFarm,
          playtime: 1000,
        },
      );

      expect(starting.userState.state.worldState).toStrictEqual({
        season: "spring",
        weather: editWeather ? "heavy_inclement" : "calm",
      });
      expect(storage.getItem(PROGRESS_KEY)).toBe(initial);

      const setItem = storage.setItem.bind(storage);
      const clock = { season: "fall", weather: editWeather ? "heavy_inclement" : "inclement" };
      vi.spyOn(storage, "setItem").mockImplementationOnce((key, value) => {
        setItem(key, value);

        expect(key).toBe(PROGRESS_KEY);
        expect(JSON.parse(value)).toMatchObject({
          worldState: { season: "fall", weather: editWeather ? "calm" : "inclement" },
        });

        if (storageEvent) {
          starting.tabWindow.dispatch("storage", { key, newValue: value });
        }
      });
      gate.resolve(undefined);
      await held;
      await settle(starting.PERSIST_DEBOUNCE_MS);

      await expect(started).resolves.toBe(true);
      expect(starting.userState.state.worldState).toStrictEqual(clock);
      expect(JSON.parse(storage.getItem(PROGRESS_KEY) ?? "null")).toMatchObject({
        local: { syncLane: { kind: "computer" } },
        progress: { mineFloor: 10, renown: 0 },
        worldState: clock,
      });

      const reloaded = await openTab();

      expect(reloaded.userState.state.worldState).toStrictEqual(clock);
    },
  );

  it.each([
    { day: undefined, season: "fall" },
    { day: { season: "spring" as const, weather: undefined }, season: "spring" },
  ])(
    "keeps the stored weather when the save leaves it unreadable ($day)",
    async ({ day, season }) => {
      const { locks } = sharedLocks();
      const storage = memoryStorage({ [PROGRESS_KEY]: buildState(1) });
      vi.stubGlobal("localStorage", storage);
      vi.stubGlobal("navigator", { locks });
      const importing = await openTab();
      await settle(importing.PERSIST_DEBOUNCE_MS);
      const other = await openTab();
      other.userState.setSeason("fall");
      other.userState.setWeather("inclement");
      await settle(other.PERSIST_DEBOUNCE_MS);

      expect(JSON.parse(storage.getItem(PROGRESS_KEY) ?? "null")).toMatchObject({
        worldState: { season: "fall", weather: "inclement" },
      });
      // The importing tab never receives the other tab's storage event.
      expect(importing.userState.state.worldState).toStrictEqual({
        season: "spring",
        weather: "calm",
      });

      const pending = importing.userState.mergeFromSave({ mineFloor: 10 }, day ? { day } : {});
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
      const { locks } = sharedLocks();
      const original = { season: "fall", weather: "inclement" };
      const storage = memoryStorage({ [PROGRESS_KEY]: buildState(1, { worldState: original }) });
      vi.stubGlobal("localStorage", storage);
      vi.stubGlobal("navigator", { locks });
      const tab = await openTab();
      if (newValue === null) {
        storage.removeItem(PROGRESS_KEY);
      } else {
        storage.setItem(PROGRESS_KEY, newValue);
      }
      tab.tabWindow.dispatch("storage", { key: PROGRESS_KEY, newValue });

      expect(tab.userState.state.worldState).toStrictEqual(original);

      const latest = { season: "summer", weather: "heavy_inclement" };
      storage.setItem(PROGRESS_KEY, buildState(5, { worldState: latest }));
      const pending = tab.userState.mergeFromSave({ mineFloor: 10 });
      await settle(tab.PERSIST_DEBOUNCE_MS);

      await expect(pending).resolves.toMatchObject({ kind: "applied" });
      expect(tab.userState.state.worldState).toStrictEqual(latest);
      expect(JSON.parse(storage.getItem(PROGRESS_KEY) ?? "null")).toMatchObject({
        worldState: latest,
      });
    },
  );

  it("merges an unsaved clock edit & retained entries with another tab's write", async () => {
    const original = JSON.parse(buildState(1)) as { progress: { almanac: string[] } };
    original.progress.almanac = ["future-item"];
    const storage = memoryStorage({ [PROGRESS_KEY]: JSON.stringify(original) });
    const { locks } = sharedLocks();
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("navigator", { locks });
    const tab = await openTab();
    tab.userState.setWeather("inclement");
    const other = buildState(5, { worldState: { season: "fall", weather: "heavy_inclement" } });
    storage.setItem(PROGRESS_KEY, other);
    const pending = tab.userState.mergeFromSave({ mineFloor: 10 });
    await settle(tab.PERSIST_DEBOUNCE_MS);

    await expect(pending).resolves.toMatchObject({ kind: "applied" });
    expect(JSON.parse(storage.getItem(PROGRESS_KEY) ?? "null")).toMatchObject({
      progress: { almanac: ["future-item"], mineFloor: 10, renown: 5 },
      worldState: { season: "fall", weather: "inclement" },
    });
    expect(tab.userState.state.worldState).toStrictEqual({ season: "fall", weather: "inclement" });
  });

  it.each([false, true])(
    "rebases a clock edit while the import waits (storage event: %s)",
    async (storageEvent) => {
      const { locks } = sharedLocks();
      const storage = memoryStorage({ [PROGRESS_KEY]: buildState(1) });
      vi.stubGlobal("localStorage", storage);
      vi.stubGlobal("navigator", { locks });
      const tab = await openTab();
      const gate = Promise.withResolvers<undefined>();
      const held = locks.request(WRITE_LOCK, () => gate.promise);
      await vi.advanceTimersByTimeAsync(1);
      const pending = tab.userState.mergeFromSave({ mineFloor: 10 });
      const other = buildState(5, { worldState: { season: "fall", weather: "heavy_inclement" } });
      storage.setItem(PROGRESS_KEY, other);
      if (storageEvent) {
        tab.tabWindow.dispatch("storage", { key: PROGRESS_KEY, newValue: other });
      }
      tab.userState.setWeather("inclement");
      gate.resolve(undefined);
      await held;
      await vi.advanceTimersByTimeAsync(1);

      await expect(pending).resolves.toMatchObject({ kind: "applied" });
      expect(JSON.parse(storage.getItem(PROGRESS_KEY) ?? "null")).toMatchObject({
        worldState: { season: "fall", weather: "heavy_inclement" },
      });
      expect(tab.userState.state.worldState).toStrictEqual({
        season: "fall",
        weather: "inclement",
      });

      await settle(tab.PERSIST_DEBOUNCE_MS);
      const reloaded = await openTab();

      expect(reloaded.userState.state.worldState).toStrictEqual({
        season: "fall",
        weather: "inclement",
      });
    },
  );

  it("keeps a pending weather edit if a later season edit makes it valid", async () => {
    const { locks } = sharedLocks();
    const storage = memoryStorage({ [PROGRESS_KEY]: buildState(1) });
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("navigator", { locks });
    const tab = await openTab();
    const gate = Promise.withResolvers<undefined>();
    const held = locks.request(WRITE_LOCK, () => gate.promise);
    await vi.advanceTimersByTimeAsync(1);
    tab.userState.setWeather("special");
    const pending = tab.userState.mergeFromSave({ mineFloor: 10 });
    const other = buildState(5, { worldState: { season: "summer", weather: "heavy_inclement" } });
    storage.setItem(PROGRESS_KEY, other);
    tab.userState.setSeason("fall");
    gate.resolve(undefined);
    await held;
    await vi.advanceTimersByTimeAsync(1);

    await expect(pending).resolves.toMatchObject({ kind: "applied" });
    expect(JSON.parse(storage.getItem(PROGRESS_KEY) ?? "null")).toMatchObject({
      worldState: { season: "summer", weather: "calm" },
    });
    expect(tab.userState.state.worldState).toStrictEqual({ season: "fall", weather: "special" });
  });

  it("rebases later removals, decreases, & record deletions onto a queued import", async () => {
    const { locks } = sharedLocks();
    const storage = memoryStorage({ [PROGRESS_KEY]: buildState(1) });
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("navigator", { locks });
    const tab = await openTab();
    tab.userState.toggleMuseumItem("turnip" as ItemId);
    tab.userState.setRenown(8);
    tab.userState.setVillagerRelationship("adeline" as VillagerId, "platonic");
    const gate = Promise.withResolvers<undefined>();
    const held = locks.request(WRITE_LOCK, () => gate.promise);
    await vi.advanceTimersByTimeAsync(1);
    void tab.userState.mergeFromSave({ mineFloor: 10 });
    tab.userState.toggleMuseumItem("turnip" as ItemId);
    tab.userState.setRenown(7);
    tab.userState.setVillagerRelationship("adeline" as VillagerId, "undecided");
    const other = JSON.parse(buildState(5)) as { progress: { museum: string[] } };
    other.progress.museum = ["future-item"];
    storage.setItem(PROGRESS_KEY, JSON.stringify(other));
    gate.resolve(undefined);
    await held;
    await settle(tab.PERSIST_DEBOUNCE_MS);

    expect(JSON.parse(storage.getItem(PROGRESS_KEY) ?? "null")).toMatchObject({
      progress: { mineFloor: 10, museum: ["future-item"], renown: 7, villagerRelationships: {} },
    });
    expect(tab.userState.state.progress.renown).toBe(7);
    expect(tab.userState.state.progress.museum.has("turnip" as ItemId)).toBe(false);
    expect(tab.userState.state.progress.villagerRelationships).not.toHaveProperty("adeline");
  });

  it("keeps the history another tab stored while merging the importing tab's", async () => {
    const { locks } = sharedLocks();
    const storage = memoryStorage({ [PROGRESS_KEY]: buildState(1) });
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("navigator", { locks });
    const tab = await openTab();

    expect(tab.userState.provenanceOf("renown")).toStrictEqual({ source: "unknown" });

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

    expect(JSON.parse(storage.getItem(PROGRESS_KEY) ?? "null")).toMatchObject({
      progress: { ...history, renown: 12 },
    });
    expect(tab.userState.provenanceOf("renown")).toStrictEqual({ source: "manual" });
    expect(tab.userState.resolutionOf("mineFloor")).toStrictEqual({ saveValue: 4 });
  });

  it("keeps an importing tab's unordered save over another tab's ordered one", async () => {
    const { locks } = sharedLocks();
    const unordered = JSON.parse(buildState(1, {}, CURRENT_SERIALIZATION_VERSION)) as {
      progress: Record<string, unknown>;
    };
    unordered.progress.lastSavePlaytime = 100;
    unordered.progress.lastSaveUnordered = true;
    const storage = memoryStorage({ [PROGRESS_KEY]: JSON.stringify(unordered) });
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("navigator", { locks });
    const tab = await openTab();
    const ordered = structuredClone(unordered);
    ordered.progress.lastSavePlaytime = 200;
    delete ordered.progress.lastSaveUnordered;
    storage.setItem(PROGRESS_KEY, JSON.stringify(ordered));

    const metadata = {
      farmName: "Fern",
      identity: { creationVersion: null, saveNumber: "123" },
      importedAt: 1000,
      playerName: "Ada",
    };
    void tab.userState.mergeFromSave({ mineFloor: 10 }, { metadata });
    await settle(tab.PERSIST_DEBOUNCE_MS);

    expect(JSON.parse(storage.getItem(PROGRESS_KEY) ?? "null")).toMatchObject({
      progress: { lastSavePlaytime: 100, lastSaveUnordered: true },
    });

    tab.userState.setRenown(3);

    expect(tab.userState.provenanceOf("renown")).toStrictEqual({ source: "manual" });
  });

  it("leaves a fact's stored provenance alone when an importing tab's save agrees", async () => {
    const { locks } = sharedLocks();
    const storage = memoryStorage({ [PROGRESS_KEY]: buildState(1) });
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("navigator", { locks });
    const tab = await openTab();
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

    expect(JSON.parse(storage.getItem(PROGRESS_KEY) ?? "null")).toMatchObject({
      progress: {
        almanac: ["potato", "turnip"],
        provenance: {
          "almanac/potato": { playtime: 50, source: "save" },
          "almanac/turnip": { source: "manual" },
        },
      },
    });
  });

  it("stores the promotion when an importing tab's save agrees with an unknown fact", async () => {
    const { locks } = sharedLocks();
    const stored = JSON.parse(buildState(1, {}, CURRENT_SERIALIZATION_VERSION)) as {
      progress: Record<string, unknown>;
    };
    stored.progress.almanac = ["turnip"];
    stored.progress.provenance = { "almanac/turnip": { source: "unknown" } };
    const storage = memoryStorage({ [PROGRESS_KEY]: JSON.stringify(stored) });
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("navigator", { locks });
    const tab = await openTab();

    void tab.userState.mergeFromSave(
      { almanac: new Set(["turnip"] as ItemId[]) },
      { playtime: 50 },
    );
    await settle(tab.PERSIST_DEBOUNCE_MS);

    expect(JSON.parse(storage.getItem(PROGRESS_KEY) ?? "null")).toMatchObject({
      progress: { provenance: { "almanac/turnip": { playtime: 50, source: "save" } } },
    });
    expect(tab.userState.provenanceOf("almanac/turnip")).toStrictEqual({
      playtime: 50,
      source: "save",
    });
  });

  it("keeps another tab's manual edit over a promotion the importing tab made", async () => {
    const { locks } = sharedLocks();
    const stored = JSON.parse(buildState(1, {}, CURRENT_SERIALIZATION_VERSION)) as {
      progress: Record<string, unknown>;
    };
    stored.progress.almanac = ["turnip"];
    stored.progress.provenance = { "almanac/turnip": { source: "unknown" } };
    const storage = memoryStorage({ [PROGRESS_KEY]: JSON.stringify(stored) });
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("navigator", { locks });
    const tab = await openTab();
    stored.progress.provenance = { "almanac/turnip": { source: "manual" } };
    storage.setItem(PROGRESS_KEY, JSON.stringify(stored));

    void tab.userState.mergeFromSave(
      { almanac: new Set(["turnip"] as ItemId[]) },
      { playtime: 50 },
    );
    await settle(tab.PERSIST_DEBOUNCE_MS);

    expect(JSON.parse(storage.getItem(PROGRESS_KEY) ?? "null")).toMatchObject({
      progress: { provenance: { "almanac/turnip": { source: "manual" } } },
    });
  });

  it("stores a guessed slash's replacement when an importing tab's save agrees", async () => {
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
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("navigator", { locks });
    const tab = await openTab();

    void tab.userState.mergeFromSave({ questStates: { [quest]: "completed" } }, { playtime: 50 });
    await settle(tab.PERSIST_DEBOUNCE_MS);

    const written = JSON.parse(storage.getItem(PROGRESS_KEY) ?? "null") as {
      progress: { provenance: Record<string, unknown> };
    };

    expect(written.progress.provenance[key]).toStrictEqual({ playtime: 40, source: "save" });
  });

  it.each(["inferred", "unknown"])(
    "doesn't stamp a %s fact's promotion on a value another tab raised",
    async (source) => {
      const { locks } = sharedLocks();
      const stored = JSON.parse(buildState(1, {}, CURRENT_SERIALIZATION_VERSION)) as {
        progress: Record<string, unknown>;
      };
      stored.progress.mineFloor = 3;
      stored.progress.provenance = { mineFloor: { source } };
      const storage = memoryStorage({ [PROGRESS_KEY]: JSON.stringify(stored) });
      vi.stubGlobal("localStorage", storage);
      vi.stubGlobal("navigator", { locks });
      const tab = await openTab();
      stored.progress.mineFloor = 5;
      storage.setItem(PROGRESS_KEY, JSON.stringify(stored));

      void tab.userState.mergeFromSave({ mineFloor: 3 }, { playtime: 50 });
      await settle(tab.PERSIST_DEBOUNCE_MS);

      expect(JSON.parse(storage.getItem(PROGRESS_KEY) ?? "null")).toMatchObject({
        progress: { mineFloor: 5, provenance: { mineFloor: { source } } },
      });
    },
  );

  it("merges an import queued behind a reset against the reset, not the old value", async () => {
    const { locks } = sharedLocks();
    const storage = memoryStorage({ [PROGRESS_KEY]: buildState(1) });
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("navigator", { locks });
    const tab = await openTab();
    void tab.userState.mergeFromSave({ mineFloor: 10 }, { playtime: 50 });
    await settle(tab.PERSIST_DEBOUNCE_MS);
    const gate = Promise.withResolvers<undefined>();
    const held = locks.request(WRITE_LOCK, () => gate.promise);
    await vi.advanceTimersByTimeAsync(1);

    tab.userState.resetProgress();
    // Re-importing the same save records exactly what the old stored value held.
    void tab.userState.mergeFromSave({ mineFloor: 10 }, { playtime: 50 });
    gate.resolve(undefined);
    await held;
    await settle(tab.PERSIST_DEBOUNCE_MS);

    expect(JSON.parse(storage.getItem(PROGRESS_KEY) ?? "null")).toMatchObject({
      progress: {
        lastSavePlaytime: 50,
        mineFloor: 10,
        provenance: { mineFloor: { playtime: 50, source: "save" } },
      },
    });
    expect(tab.userState.provenanceOf("mineFloor")).toStrictEqual({ playtime: 50, source: "save" });
  });

  it("rebases the history of edits made after a queued import", async () => {
    const { locks } = sharedLocks();
    const storage = memoryStorage({ [PROGRESS_KEY]: buildState(1) });
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("navigator", { locks });
    const tab = await openTab();
    tab.userState.keepMine("renown", 9);
    const gate = Promise.withResolvers<undefined>();
    const held = locks.request(WRITE_LOCK, () => gate.promise);
    await vi.advanceTimersByTimeAsync(1);
    void tab.userState.mergeFromSave({ mineFloor: 10 }, { playtime: 50 });
    tab.userState.setRenown(7);
    const other = JSON.parse(buildState(5, {}, CURRENT_SERIALIZATION_VERSION)) as {
      progress: Record<string, unknown>;
    };
    other.progress.museum = ["turnip"];
    other.progress.provenance = { "museum/turnip": { source: "manual" } };
    storage.setItem(PROGRESS_KEY, JSON.stringify(other));
    gate.resolve(undefined);
    await held;
    await settle(tab.PERSIST_DEBOUNCE_MS);

    const stored = JSON.parse(storage.getItem(PROGRESS_KEY) ?? "null") as {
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
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("navigator", { locks });
    const tab = await openTab();
    const gate = Promise.withResolvers<undefined>();
    const held = locks.request(WRITE_LOCK, () => gate.promise);
    await vi.advanceTimersByTimeAsync(1);
    tab.userState.restoreBackup(buildState(20));
    tab.userState.resetProgress();
    gate.resolve(undefined);
    await held;
    await settle(tab.PERSIST_DEBOUNCE_MS);

    expect(writes.map(({ value }) => storedRenownOf(value))).toStrictEqual([20, 0]);
    expect(tab.userState.state.progress.renown).toBe(0);
  });

  it("writes every progress change while holding the progress Web Lock", async () => {
    const { locks, state } = sharedLocks();
    const { storage, writes } = recordingStorage({ [PROGRESS_KEY]: buildState(1) }, state);
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("navigator", { locks });

    const tab = await openTab();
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

  it("doesn't let a stale tab's auto-save overwrite another tab's confirmed write", async () => {
    const { locks, state } = sharedLocks();
    const { storage, writes } = recordingStorage({ [PROGRESS_KEY]: buildState(1) }, state);
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("navigator", { locks });

    const stale = await openTab();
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

    const reloaded = await openTab();

    expect(reloaded.userState.state.progress.renown).toBe(20);
  });

  it("lets a restore win over the same tab's pending auto-save", async () => {
    const { locks, state } = sharedLocks();
    const { storage, writes } = recordingStorage({ [PROGRESS_KEY]: buildState(1) }, state);
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("navigator", { locks });

    const tab = await openTab();
    const gate = Promise.withResolvers<undefined>();
    const held = locks.request(WRITE_LOCK, () => gate.promise);
    await vi.advanceTimersByTimeAsync(1);
    tab.userState.setRenown(5);
    // Let the debounce expire while a different operation holds the lock. The auto-save is
    // already queued when the player confirms the restore, rather than merely scheduled.
    await vi.advanceTimersByTimeAsync(tab.PERSIST_DEBOUNCE_MS);

    expect(state.requests).toStrictEqual([WRITE_LOCK, WRITE_LOCK]);
    expect(tab.userState.restoreBackup(buildState(20))).toStrictEqual({ ok: true });
    expect(state.requests).toStrictEqual([WRITE_LOCK, WRITE_LOCK, WRITE_LOCK]);
    expect(writes).toStrictEqual([]);
    expect(tab.userState.state.progress.renown).toBe(20);

    // A later edit must follow the captured restore, never leak through the superseded write.
    tab.userState.setRenown(21);
    gate.resolve(undefined);
    await held;
    await settle(tab.PERSIST_DEBOUNCE_MS);

    expect(writes.map(({ value }) => storedRenownOf(value))).toStrictEqual([20, 21]);
    expect(storedRenown(storage)).toBe(21);
    expect(tab.userState.state.progress.renown).toBe(21);

    const reloaded = await openTab();

    expect(reloaded.userState.state.progress.renown).toBe(21);
  });

  it("refuses to replace a newer build's data that another tab wrote meanwhile", async () => {
    const { locks, state } = sharedLocks();
    const { storage } = recordingStorage({ [PROGRESS_KEY]: buildState(1) }, state);
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("navigator", { locks });

    const tab = await openTab();
    const newer = buildState(30, {}, NEWER_VERSION);
    storage.setItem(PROGRESS_KEY, newer);

    expect(tab.userState.restoreBackup(buildState(20))).toStrictEqual({ ok: true });

    await settle(0);

    expect(storage.getItem(PROGRESS_KEY)).toBe(newer);
    expect(tab.userState.persistenceFailureKind).toBe("newer-data");
  });

  it("keeps the pagehide flush synchronous & compare-before-write", async () => {
    const { locks, state } = sharedLocks();
    const { storage, writes } = recordingStorage({ [PROGRESS_KEY]: buildState(1) }, state);
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("navigator", { locks });

    const tab = await openTab();
    tab.userState.setRenown(6);
    await vi.advanceTimersByTimeAsync(0);
    tab.tabWindow.dispatch("pagehide");

    expect(storedRenown(storage)).toBe(6);
    expect(writes).toStrictEqual([{ held: false, value: storage.getItem(PROGRESS_KEY) }]);

    // Another tab writes; a later flush adopts its value rather than writing over it.
    const other = buildState(40);
    storage.setItem(PROGRESS_KEY, other);
    tab.userState.setRenown(7);
    await vi.advanceTimersByTimeAsync(0);
    tab.tabWindow.dispatch("pagehide");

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

describe("this device's local section", () => {
  beforeEach(setUp);

  afterEach(tearDown);

  it.each(["resetProgress", "resetAll", "cancelLaneChoice"] as const)(
    "settles a queued manual choice followed by %s",
    async (action) => {
      const { locks } = sharedLocks();
      const storage = memoryStorage({});
      vi.stubGlobal("localStorage", storage);
      vi.stubGlobal("navigator", { locks });
      const { PERSIST_DEBOUNCE_MS, userState: store } = await openTab();
      const item = "turnip" as ItemId;
      store.toggleAlmanacItem(item);

      expect(store.trackingLaneNeeded).toBe(true);

      const gate = Promise.withResolvers<undefined>();
      const held = locks.request(WRITE_LOCK, () => gate.promise);
      await vi.advanceTimersByTimeAsync(1);
      const chosen = store.startTrackingByHand();

      expect(store.trackingLaneNeeded).toBe(false);
      expect(storage.getItem(PROGRESS_KEY)).toBeNull();

      store[action]();
      gate.resolve(undefined);
      await held;
      await settle(PERSIST_DEBOUNCE_MS);

      // The dialog sends the same close notification when a choice closes it automatically.
      const kept = action === "cancelLaneChoice";

      await expect(chosen).resolves.toBe(kept);
      expect(store.state.progress.almanac.has(item)).toBe(kept);
      expect(JSON.parse(storage.getItem(PROGRESS_KEY) ?? "null")).toMatchObject({
        progress: { almanac: kept ? [item] : [] },
      });

      const fresh = await openTab();

      expect(fresh.userState.state.progress.almanac.has(item)).toBe(kept);
      expect(fresh.userState.trackingLane).toBe(kept ? "manual" : undefined);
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

    expect(JSON.parse(storage.getItem(PROGRESS_KEY) ?? "null")).toMatchObject({ local });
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

    const stored = JSON.parse(storage.getItem(PROGRESS_KEY) ?? "null") as Record<string, unknown>;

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
    expect(JSON.parse(storage.getItem(PROGRESS_KEY) ?? "null")).toMatchObject({
      local: { farmSwitchBackup: local.farmSwitchBackup },
    });
    expect(JSON.parse(storage.getItem(PROGRESS_KEY) ?? "null")).not.toHaveProperty(
      "local.syncReceipt",
    );

    tab.userState.resetAll();
    await settle(0);

    expect(JSON.parse(storage.getItem(PROGRESS_KEY) ?? "null")).not.toHaveProperty("local");
  });
});

const storedRenownOf = (json: string): number =>
  (JSON.parse(json) as { progress: { renown: number } }).progress.renown;
