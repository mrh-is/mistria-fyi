import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SyncedSave } from "#lib/stores/user-state.svelte.js";
import { memoryStorage } from "#lib/test-utils/memory-storage.js";
import type { ItemId } from "#lib/types/tracker-data.js";

const PROGRESS_KEY = "mistria-fyi:progress";
const KEY = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8";
const TOKEN = "__________________________________________8";
const OTHER_KEY = "BBECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8";
const RETIRE = { mailboxId: "Um4iPaITziwZ-9gBeM0c6g", token: TOKEN };
const SAVED_ITEM = "apple" as ItemId;
const HAND_ITEM = "pear" as ItemId;

interface StoredBlob {
  lastImport: { farmName: null | string } | null;
  local?: Record<string, unknown>;
  progress: { almanac: string[]; renown: number };
  worldState: { season: string; weather: string };
}

const blob = (local?: Record<string, unknown>, renown = 7): string =>
  JSON.stringify({
    ...(local ? { local } : {}),
    lastImport: null,
    progress: {
      almanac: [HAND_ITEM],
      animalCosmetics: {},
      animals: {},
      cosmetics: [],
      mineFloor: 0,
      museum: [],
      renown,
      spells: [],
    },
    version: 1,
    worldState: { season: "spring", weather: "calm" },
  });

const SAVE: SyncedSave = {
  completed: { almanac: new Set([SAVED_ITEM]) },
  day: { season: "fall", weather: "special" },
  metadata: {
    farmName: "Sunny Meadow",
    identity: { creationVersion: null, saveNumber: "1315159680" },
    importedAt: 1,
    playerName: "Robin",
  },
  playtime: 3600,
};

let storage: Storage;

const stored = (): StoredBlob => JSON.parse(storage.getItem(PROGRESS_KEY) ?? "null") as StoredBlob;

const openStore = async (initial?: string) => {
  storage = memoryStorage(initial === undefined ? {} : { [PROGRESS_KEY]: initial });
  vi.stubGlobal("localStorage", storage);
  vi.stubGlobal("navigator", {});
  vi.stubGlobal("window", { addEventListener: () => {} });
  vi.resetModules();
  const { userState } = await import("#lib/stores/user-state.svelte.js");
  userState.loadFromStorage();
  return userState;
};

const setUp = () => {
  vi.useFakeTimers();
};

const tearDown = async () => {
  await vi.runAllTimersAsync();
  vi.useRealTimers();
};

const openExistingLaneState = async () => {
  const backup = { backup: {}, farmName: "Old Farm" };
  const userState = await openStore(
    blob({
      farmSwitchBackup: backup,
      syncPendingRetires: [RETIRE],
      syncReceipt: { counter: 1, hash: "h".repeat(43) },
    }),
  );
  return { backup, userState };
};

const recordProgressWrites = () => {
  let writes = 0;
  const setItem = storage.setItem.bind(storage);
  storage.setItem = (key, value) => {
    if (key === PROGRESS_KEY) {
      writes++;
    }
    setItem(key, value);
  };
  return () => writes;
};

describe("starting a syncing lane", () => {
  beforeEach(setUp);

  afterEach(tearDown);

  it("erases progress & applies the first save in the write that records the lane", async () => {
    const { backup, userState } = await openExistingLaneState();
    const countWrites = recordProgressWrites();
    await userState.startSyncLane({ key: KEY, kind: "following" }, SAVE);

    expect(countWrites()).toBe(1);

    const after = stored();

    expect({
      almanac: after.progress.almanac,
      farm: after.lastImport?.farmName,
      renown: after.progress.renown,
      worldState: after.worldState,
    }).toStrictEqual({
      almanac: [SAVED_ITEM],
      farm: "Sunny Meadow",
      renown: 0,
      worldState: { season: "fall", weather: "special" },
    });
    expect(after.local).toStrictEqual({
      farmSwitchBackup: backup,
      syncLane: { key: KEY, kind: "following" },
      syncPendingRetires: [RETIRE],
      trackingLane: "sync",
    });
    expect(userState.syncLane).toStrictEqual({ key: KEY, kind: "following" });
    expect(userState.provenanceOf(`almanac/${SAVED_ITEM}`)).toStrictEqual({
      playtime: 3600,
      source: "save",
    });
  });

  it("stores nothing until the first save applies", async () => {
    const userState = await openStore(blob());

    expect(userState.syncLane).toBeUndefined();
    expect(stored().local).toBeUndefined();
  });

  it("keeps the clock's values that the first save can't say", async () => {
    const userState = await openStore(blob());
    userState.setSeason("summer");
    userState.setWeather("inclement");

    const day = { season: "fall", weather: undefined } as const;
    await userState.startSyncLane({ kind: "computer" }, { ...SAVE, day });

    expect(stored().worldState).toStrictEqual({ season: "fall", weather: "inclement" });

    await userState.stopSyncing();
    await userState.startSyncLane(
      { kind: "computer" },
      { ...SAVE, day: { season: undefined, weather: undefined } },
    );

    expect(stored().worldState).toStrictEqual({ season: "fall", weather: "inclement" });
  });

  it("leaves the lane & key out of a backup", async () => {
    const userState = await openStore(blob());
    await userState.startSyncLane({ kind: "computer" }, SAVE);

    expect(JSON.parse(userState.exportBackup())).not.toHaveProperty("local");
  });
});

describe("leaving a lane", () => {
  beforeEach(setUp);

  afterEach(tearDown);

  it("keeps progress & history when the device stops syncing", async () => {
    const userState = await openStore(
      blob({
        syncLane: { key: KEY, kind: "following" },
        syncReceipt: { counter: 3, hash: "h".repeat(43) },
      }),
    );
    await userState.stopSyncing();
    const after = stored();

    expect(after.progress.almanac).toStrictEqual([HAND_ITEM]);
    expect(after.progress.renown).toBe(7);
    expect(after.local).toStrictEqual({ trackingLane: "manual" });
    expect(userState.syncLane).toBeUndefined();
  });

  it("queues the computer's code to retire in the same write that leaves", async () => {
    const userState = await openStore(
      blob({ syncLane: { code: { key: KEY, token: TOKEN }, kind: "computer" } }),
    );
    await userState.stopSyncing({ code: { key: KEY, token: TOKEN }, retire: RETIRE });

    expect(stored().local).toStrictEqual({ syncPendingRetires: [RETIRE], trackingLane: "manual" });
    expect(userState.syncPendingRetires).toStrictEqual([RETIRE]);

    await userState.confirmRetired([RETIRE]);

    expect(stored().local).toStrictEqual({ trackingLane: "manual" });
  });
});

describe("the Data page's reset in a syncing lane", () => {
  beforeEach(setUp);

  afterEach(tearDown);

  it("erases progress & the receipt but stays in the lane", async () => {
    const userState = await openStore(
      blob({ syncLane: { kind: "computer" }, syncReceipt: { counter: 3, hash: "h".repeat(43) } }),
    );
    userState.resetProgress();
    const after = stored();

    expect(after.progress.renown).toBe(0);
    expect(after.local).toStrictEqual({ syncLane: { kind: "computer" }, trackingLane: "sync" });
    expect(userState.syncLane).toStrictEqual({ kind: "computer" });
  });
});

describe("codes", () => {
  beforeEach(setUp);

  afterEach(tearDown);

  it("retires a replaced code only once the new one is stored", async () => {
    const userState = await openStore(
      blob({ syncLane: { code: { key: KEY, token: TOKEN }, kind: "computer" } }),
    );
    await userState.setSharedCode(
      { key: OTHER_KEY, token: TOKEN },
      { code: { key: KEY, token: TOKEN }, retire: RETIRE },
    );

    expect(stored().local).toStrictEqual({
      syncLane: { code: { key: OTHER_KEY, token: TOKEN }, kind: "computer" },
      syncPendingRetires: [RETIRE],
      trackingLane: "sync",
    });
  });

  it("switches the key a following lane reads without leaving it", async () => {
    const userState = await openStore(
      blob({
        syncLane: { key: KEY, kind: "following" },
        syncReceipt: { counter: 3, hash: "h".repeat(43) },
      }),
    );
    await userState.switchFollowKey(OTHER_KEY);

    expect(stored().local).toStrictEqual({
      syncLane: { key: OTHER_KEY, kind: "following" },
      trackingLane: "sync",
    });
    expect(stored().progress.renown).toBe(7);
  });

  it("drops a malformed lane without quarantining progress", async () => {
    const userState = await openStore(blob({ syncLane: { key: "short", kind: "following" } }));

    expect(userState.syncLane).toBeUndefined();
    expect(userState.syncBlocked).toBe(false);
    expect(userState.state.progress.renown).toBe(7);
  });
});

describe("writes that don't land, & other tabs", () => {
  beforeEach(setUp);

  afterEach(tearDown);

  it("gives progress back when the lane start can't be stored", async () => {
    const userState = await openStore(blob());
    const setItem = storage.setItem.bind(storage);
    storage.setItem = () => {
      throw new Error("quota");
    };

    await expect(userState.startSyncLane({ key: KEY, kind: "following" }, SAVE)).resolves.toBe(
      false,
    );
    expect(userState.state.progress.renown).toBe(7);
    expect(userState.syncLane).toBeUndefined();

    // A later write that does land stores the player's progress, not the erase.
    storage.setItem = setItem;

    await expect(userState.stopSyncing()).resolves.toBe(true);

    const { almanac, renown } = stored().progress;

    expect({ almanac, renown }).toStrictEqual({ almanac: [HAND_ITEM], renown: 7 });
  });

  it("starts no lane once the player has left, checked as the write runs", async () => {
    const userState = await openStore(blob());
    const before = storage.getItem(PROGRESS_KEY);

    await expect(
      userState.startSyncLane({ kind: "computer" }, SAVE, { stillWanted: () => false }),
    ).resolves.toBe(false);
    expect(storage.getItem(PROGRESS_KEY)).toBe(before);
    expect(userState.state.progress.renown).toBe(7);
  });

  it("keeps another tab's newer progress when only the code changes", async () => {
    const userState = await openStore(
      blob({ syncLane: { code: { key: KEY, token: TOKEN }, kind: "computer" } }),
    );
    // Another tab stores newer progress; this tab hasn't heard about it yet.
    storage.setItem(
      PROGRESS_KEY,
      blob({ syncLane: { code: { key: KEY, token: TOKEN }, kind: "computer" } }, 9),
    );

    await expect(
      userState.setSharedCode(
        { key: OTHER_KEY, token: TOKEN },
        { code: { key: KEY, token: TOKEN }, retire: RETIRE },
      ),
    ).resolves.toBe(true);
    expect(stored().progress.renown).toBe(9);
    expect(stored().local).toMatchObject({ syncLane: { code: { key: OTHER_KEY } } });
    expect(userState.state.progress.renown).toBe(9);
  });

  it("refuses to replace a code another tab already replaced", async () => {
    const userState = await openStore(
      blob({ syncLane: { code: { key: KEY, token: TOKEN }, kind: "computer" } }),
    );
    const theirs = blob({ syncLane: { code: { key: OTHER_KEY, token: TOKEN }, kind: "computer" } });
    storage.setItem(PROGRESS_KEY, theirs);
    const mine = "CCECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8";

    await expect(
      userState.setSharedCode(
        { key: mine, token: TOKEN },
        { code: { key: KEY, token: TOKEN }, retire: RETIRE },
      ),
    ).resolves.toBe(false);
    expect(storage.getItem(PROGRESS_KEY)).toBe(theirs);
  });
});

const queueLaneStart = async () => {
  const gate = Promise.withResolvers<undefined>();
  const userState = await openStore(blob());
  await userState.startTrackingByHand();
  vi.stubGlobal("navigator", {
    locks: {
      request: async (_name: string, task: () => unknown) => {
        await gate.promise;
        return task();
      },
    },
  });
  let wanted = true;
  const started = userState.startSyncLane({ key: KEY, kind: "following" }, SAVE, {
    stillWanted: () => wanted,
  });
  const cancel = () => {
    wanted = false;
    gate.resolve(undefined);
  };
  return { cancel, started, userState };
};

const liveLaneAndRenown = (userState: Awaited<ReturnType<typeof openStore>>) => ({
  lane: userState.syncLane,
  renown: userState.state.progress.renown,
});

describe("cancelled lane changes", () => {
  beforeEach(setUp);

  afterEach(tearDown);

  it("leaves live progress alone until the lane start's write lands", async () => {
    const { cancel, started, userState } = await queueLaneStart();

    // While the write waits for the lock, the player leaves & edits progress by hand.
    expect(liveLaneAndRenown(userState)).toStrictEqual({ lane: undefined, renown: 7 });

    userState.setRenown(8);
    cancel();

    await expect(started).resolves.toBe(false);
    expect(liveLaneAndRenown(userState)).toStrictEqual({ lane: undefined, renown: 8 });
    expect(userState.state.progress.almanac.has(HAND_ITEM)).toBe(true);
    expect(stored().local).toStrictEqual({ trackingLane: "manual" });
  });

  it("keeps the followed key when a switch is cancelled inside the lock", async () => {
    const userState = await openStore(
      blob({
        syncLane: { key: KEY, kind: "following" },
        syncReceipt: { counter: 3, hash: "h".repeat(43) },
      }),
    );

    await expect(userState.switchFollowKey(OTHER_KEY, () => false)).resolves.toBe(false);
    expect(stored().local).toStrictEqual({
      syncLane: { key: KEY, kind: "following" },
      syncReceipt: { counter: 3, hash: "h".repeat(43) },
    });
  });
});
