import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SyncedSave } from "#lib/sync/lane-state.js";
import { memoryStorage } from "#lib/test-utils/memory-storage.js";
import { readStored } from "#lib/test-utils/read-stored.js";
import type { ItemId } from "#lib/types/tracker-data.js";

const key = "mistria-fyi:progress";
const item = "turnip" as ItemId;
let storage: Storage;

const openStore = async () => {
  vi.resetModules();
  const { userState } = await import("./user-state.svelte.js");
  userState.loadFromStorage();
  return userState;
};

const holdFirstEdit = async () => {
  const store = await openStore();
  store.toggleAlmanacItem(item);
  return store;
};

const setUp = () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  storage = memoryStorage({});
  vi.stubGlobal("localStorage", storage);
  vi.stubGlobal("navigator", {});
  vi.stubGlobal("window", { addEventListener: () => {} });
};

const tearDown = () => {
  // A store from this test must not auto-save against the next test's storage.
  vi.clearAllTimers();
  vi.unstubAllGlobals();
  vi.useRealTimers();
};

describe("choosing a tracking lane", () => {
  beforeEach(setUp);

  afterEach(tearDown);

  it("holds the first edit until a manual lane is durable", async () => {
    const store = await holdFirstEdit();

    expect(store.trackingLaneNeeded).toBe(true);
    expect(store.state.progress.almanac.has(item)).toBe(false);
    expect(storage.getItem(key)).toBeNull();
  });

  it("replays the first edit when the manual lane is saved", async () => {
    const store = await holdFirstEdit();

    await expect(store.startTrackingByHand()).resolves.toBe(true);
    expect(store.trackingLane).toBe("manual");
    expect(store.state.progress.almanac.has(item)).toBe(true);
  });

  it("loads the saved manual lane & its first edit", async () => {
    const store = await holdFirstEdit();
    await store.startTrackingByHand();
    // An explicit backup restore flushes the held edit without depending on a timer.
    store.restoreBackup(store.exportBackup());
    const fresh = await openStore();

    expect(fresh.trackingLane).toBe("manual");
    expect(fresh.state.progress.almanac.has(item)).toBe(true);
  });

  it("discards a cancelled edit", async () => {
    const store = await openStore();
    store.toggleAlmanacItem(item);

    expect(store.trackingLaneNeeded).toBe(true);

    store.cancelLaneChoice();

    expect(store.trackingLaneNeeded).toBe(false);

    await store.startTrackingByHand();

    expect(store.state.progress.almanac.has(item)).toBe(false);
  });

  it("does not apply an edit if storing the lane fails", async () => {
    const store = await openStore();
    store.toggleAlmanacItem(item);
    storage.setItem = () => {
      throw new DOMException("Full", "QuotaExceededError");
    };

    await expect(store.startTrackingByHand()).resolves.toBe(false);
    expect(store.state.progress.almanac.has(item)).toBe(false);
    expect(storage.getItem(key)).toBeNull();
  });

  it("allows in-memory edits when persistence is unavailable", async () => {
    storage.getItem = () => {
      throw new DOMException("Denied", "SecurityError");
    };
    const store = await openStore();
    store.toggleAlmanacItem(item);

    expect(store.trackingLaneNeeded).toBe(false);
    expect(store.state.progress.almanac.has(item)).toBe(true);
  });

  it("replays a held edit against another tab’s latest progress", async () => {
    const store = await openStore();
    store.toggleAlmanacItem(item);
    const concurrent = JSON.parse(store.exportBackup()) as { progress: { renown: number } };
    concurrent.progress.renown = 7;
    storage.setItem(key, JSON.stringify(concurrent));
    await store.startTrackingByHand();

    expect(store.state.progress.renown).toBe(7);
    expect(store.state.progress.almanac.has(item)).toBe(true);
  });

  it("records a manual import and its lane together", async () => {
    const store = await openStore();
    const result = await store.mergeFromSave({ renown: 3 });

    expect(result.kind).toBe("applied");
    expect(readStored(storage, key)).toMatchObject({
      local: { trackingLane: "manual" },
      progress: { renown: 3 },
    });

    const fresh = await openStore();

    expect(fresh.trackingLane).toBe("manual");
  });
});

describe("first edits while choosing sync", () => {
  beforeEach(setUp);

  afterEach(tearDown);

  it.each([
    [false, []],
    [true, [item]],
  ] as const)(
    "preserves the first check-off through sync even when already saved: %s",
    async (_alreadySaved, almanac) => {
      const store = await openStore();
      store.toggleAlmanacItem(item);

      expect(store.trackingLaneNeeded).toBe(true);

      store.chooseSyncTracking();

      expect(store.trackingLaneNeeded).toBe(false);
      expect(store.state.progress.almanac.has(item)).toBe(false);

      const save: SyncedSave = {
        completed: { almanac: new Set<ItemId>(almanac) },
        day: { season: "spring", weather: "calm" },
        metadata: {
          farmName: null,
          identity: { creationVersion: null, saveNumber: "123" },
          importedAt: 1,
          playerName: null,
        },
        playtime: 100,
      };

      await expect(store.startSyncLane({ kind: "computer" }, save)).resolves.toBe(true);
      expect({
        checked: store.state.progress.almanac.has(item),
        lane: store.trackingLane,
      }).toStrictEqual({ checked: true, lane: "sync" });
    },
  );

  it("drops the held check-off when sync setup is cancelled", async () => {
    const store = await openStore();
    store.toggleAlmanacItem(item);
    store.chooseSyncTracking();
    store.cancelLaneChoice();
    await store.startTrackingByHand();

    expect(store.state.progress.almanac.has(item)).toBe(false);
  });
});
