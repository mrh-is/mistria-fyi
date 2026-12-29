import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { memoryStorage } from "#lib/test-utils/memory-storage.js";
import type { ItemId } from "#lib/types/tracker-data.js";
import { CURRENT_SERIALIZATION_VERSION } from "#lib/types/user-progress.js";

const PROGRESS_KEY = "mistria-fyi:progress";
const TURNIP = "turnip" as ItemId;

const blob = (renown: number, local?: Record<string, unknown>): string =>
  JSON.stringify({
    lastImport: null,
    local: local ?? { trackingLane: "manual" },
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
    version: CURRENT_SERIALIZATION_VERSION,
    worldState: { season: "spring", weather: "calm" },
  });

const installTabGlobals = (storage: Storage, events: EventTarget) => {
  vi.stubGlobal("localStorage", storage);
  vi.stubGlobal("navigator", {});
  vi.stubGlobal("window", events);
};

const open = async (initial?: string) => {
  const storage = memoryStorage(initial === undefined ? {} : { [PROGRESS_KEY]: initial });
  const events = new EventTarget();
  installTabGlobals(storage, events);
  vi.resetModules();
  // Load the public entry point first, as a feature consumer does.
  const features = await import("./index.js");
  const { PERSIST_DEBOUNCE_MS, userState } = await import("#lib/stores/user-state.svelte.js");
  userState.loadFromStorage();
  await vi.advanceTimersByTimeAsync(PERSIST_DEBOUNCE_MS);
  return { ...features, events, storage, userState };
};

const notifyExternalWrite = (
  { events, storage }: Pick<Awaited<ReturnType<typeof open>>, "events" | "storage">,
  newValue: string,
) => {
  storage.setItem(PROGRESS_KEY, newValue);
  const event = Object.assign(new Event("storage"), { key: PROGRESS_KEY, newValue });
  events.dispatchEvent(event);
};

const openAfterImport = async () => {
  const tab = await open(blob(4));
  const metadata = {
    farmName: "Fern",
    identity: { creationVersion: null, saveNumber: "123" },
    importedAt: 1000,
    playerName: "Ada",
  };
  const result = tab.progressImport.mergeFromSave({ mineFloor: 10 }, { metadata });

  await expect(result).resolves.toMatchObject({ kind: "applied" });

  return { ...tab, metadata };
};

describe("progress feature facades", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("shares imported progress & backups with the compatibility API", async () => {
    const { metadata, progressBackup, progressImport, userState } = await openAfterImport();

    expect(userState.state.progress).toMatchObject({ mineFloor: 10, renown: 4 });
    expect(progressImport.lastImport).toStrictEqual(metadata);
    expect(progressBackup.exportBackup()).toBe(userState.exportBackup());
    expect(JSON.parse(progressBackup.exportBackup())).not.toHaveProperty("local");
  });

  it("reflects a compatibility restore in the import & backup facades", async () => {
    const { progressBackup, progressImport, userState } = await openAfterImport();

    expect(userState.restoreBackup(blob(2))).toStrictEqual({ ok: true });
    expect(progressImport.lastImport).toBeNull();

    const restored = JSON.parse(progressBackup.exportBackup()) as { progress: { renown: number } };

    expect(restored.progress.renown).toBe(2);
  });

  it("preserves progress when a strict backup restore fails", async () => {
    const { progressBackup, userState } = await openAfterImport();
    const before = progressBackup.exportBackup();

    expect(progressBackup.restoreBackup("broken")).toStrictEqual({
      error: "malformed-json",
      ok: false,
    });
    expect(userState.exportBackup()).toBe(before);
  });

  it("updates feature & compatibility lane getters after an external write", async () => {
    const tab = await open(blob(4));
    const { progressSyncing, userState } = tab;

    expect({ facade: progressSyncing.syncLane, store: userState.syncLane }).toStrictEqual({
      facade: undefined,
      store: undefined,
    });

    const synced = blob(9, { syncLane: { kind: "computer" }, trackingLane: "sync" });
    notifyExternalWrite(tab, synced);

    expect(progressSyncing.syncLane).toStrictEqual({ kind: "computer" });
    expect(userState.syncLane).toStrictEqual({ kind: "computer" });
    expect(userState.trackingLane).toBe("sync");
    expect(progressSyncing.syncBlocked).toBe(false);
  });

  it("exposes quarantine through the facades & the compatibility store", async () => {
    const tab = await open(blob(4));
    const { progressBackup, progressSyncing, userState } = tab;
    notifyExternalWrite(tab, blob(9, { syncLane: { kind: "computer" }, trackingLane: "sync" }));
    notifyExternalWrite(tab, "broken");

    expect(progressBackup.unreadableData).toBe("broken");
    expect(userState.unreadableData).toBe("broken");
    expect(progressSyncing.syncBlocked).toBe(true);
    expect(userState.syncBlocked).toBe(true);
  });

  it("cancels pending edits through the sync facade", async () => {
    const { progressSyncing, userState } = await open();
    userState.toggleMuseumItem(TURNIP);

    expect(progressSyncing.trackingLaneNeeded).toBe(true);
    expect(userState.trackingLaneNeeded).toBe(true);

    progressSyncing.chooseSyncTracking();

    expect(userState.trackingLaneNeeded).toBe(false);

    progressSyncing.cancelLaneChoice();
    // Starting a lane replays any edit that's still held.
    await progressSyncing.startTrackingByHand();

    expect(userState.state.progress.museum.has(TURNIP)).toBe(false);
  });

  it("replays pending edits & keeps the manual lane after reset", async () => {
    const { progressBackup, progressSyncing, userState } = await open();
    userState.toggleMuseumItem(TURNIP);

    await expect(progressSyncing.startTrackingByHand()).resolves.toBe(true);
    expect(userState.state.progress.museum.has(TURNIP)).toBe(true);
    expect(progressSyncing.trackingLane).toBe("manual");

    progressBackup.resetProgress();

    expect(userState.state.progress.museum.size).toBe(0);
    expect(userState.trackingLane).toBe("manual");
  });
});
