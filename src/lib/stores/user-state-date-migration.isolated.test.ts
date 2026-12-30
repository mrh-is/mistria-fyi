import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { trackerData } from "#lib/data/index.js";
import type { SerializedState } from "#lib/stores/progress-storage/schemas.js";
import { PROGRESS_STORAGE_KEY, QUARANTINE_STORAGE_KEY } from "#lib/stores/storage-keys.js";
import type { userState as UserStateStore } from "#lib/stores/user-state.svelte.js";
import { memoryStorage } from "#lib/test-utils/memory-storage.js";
import { readStored } from "#lib/test-utils/read-stored.js";
import type { ItemId } from "#lib/types/tracker-data.js";
import { CURRENT_SERIALIZATION_VERSION } from "#lib/types/user-progress.js";

let userState: typeof UserStateStore;

const exportedState = (): SerializedState =>
  JSON.parse(userState.exportBackup()) as SerializedState;

const legacyBackup = (version: number, dates: unknown = Object.keys(trackerData.dates)): string => {
  const current = exportedState();
  return JSON.stringify({
    ...current,
    progress: {
      ...current.progress,
      almanac: ["inn_menu", "turnip"],
      dates,
      provenance: {
        "almanac/inn_menu": { playtime: 123, source: "save" },
        "dates/inn_meal": { source: "manual" },
        "dates/unknown_date": { source: "unknown" },
      },
      resolutions: {
        "almanac/turnip": { saveValue: false },
        "dates/inn_meal": { saveValue: true },
      },
    },
    version,
    worldState: { season: "summer", weather: "inclement" },
  });
};

const openLegacyStorage = async () => {
  const storage = memoryStorage({ [PROGRESS_STORAGE_KEY]: legacyBackup(3) });
  let flush: (() => void) | undefined;
  vi.stubGlobal("window", {
    addEventListener(type: string, listener: () => void) {
      if (type === "pagehide") {
        flush = listener;
      }
    },
  });
  vi.stubGlobal("localStorage", storage);
  vi.resetModules();
  ({ userState } = await import("#lib/stores/user-state.svelte.js"));
  userState.loadFromStorage();
  return { flush, storage };
};

const historyKeys = (history: object | undefined) => Object.keys(history ?? {});

const flushLegacyEdit = (flush: (() => void) | undefined) => {
  userState.setRenown(10);

  expect(flush).toBeDefined();

  flush?.();
};

describe("retired Dates progress", () => {
  beforeEach(async () => {
    vi.resetModules();
    ({ userState } = await import("#lib/stores/user-state.svelte.js"));
  });

  afterEach(() => {
    userState.resetAll();
    vi.unstubAllGlobals();
  });

  it.each([1, 2, 3])("keeps the clock & almanac from a version %i backup", (version) => {
    expect(userState.restoreBackup(legacyBackup(version))).toStrictEqual({ ok: true });

    const exported = exportedState();

    expect(exported.version).toBe(CURRENT_SERIALIZATION_VERSION);
    expect(exported.progress.almanac).toStrictEqual(["inn_menu", "turnip"]);
    expect(exported.worldState).toStrictEqual({ season: "summer", weather: "inclement" });
  });

  it.each([1, 2, 3])("drops retired dates & their history from a version %i backup", (version) => {
    expect(userState.restoreBackup(legacyBackup(version))).toStrictEqual({ ok: true });

    const { progress } = exportedState();

    expect(progress).not.toHaveProperty("dates");
    expect(progress).not.toHaveProperty("legacyDates");
    expect(historyKeys(progress.provenance)).not.toContain("dates/inn_meal");
    expect(historyKeys(progress.resolutions)).not.toContain("dates/inn_meal");
  });

  it.each([1, 2, 3])("writes a stable backup after restoring version %i", (version) => {
    expect(userState.restoreBackup(legacyBackup(version))).toStrictEqual({ ok: true });

    const written = userState.exportBackup();

    expect(userState.restoreBackup(written)).toStrictEqual({ ok: true });
    expect(userState.exportBackup()).toBe(written);
  });

  it("preserves canonical inspiration history while dropping retired history", () => {
    expect(userState.restoreBackup(legacyBackup(3))).toStrictEqual({ ok: true });
    expect(exportedState().progress.provenance).toStrictEqual({
      "almanac/inn_menu": { playtime: 123, source: "save" },
    });
    expect(exportedState().progress.resolutions).toStrictEqual({
      "almanac/turnip": { saveValue: false },
    });
  });

  it.each(["unknown_date", null, [42], ["constructor", "unknown_date"]])(
    "silently drops obsolete values, including malformed or unknown ones: %j",
    (dates) => {
      expect(userState.restoreBackup(legacyBackup(1, dates))).toStrictEqual({ ok: true });
      expect(exportedState().progress.almanac).toStrictEqual(["inn_menu", "turnip"]);
      expect(exportedState().progress).not.toHaveProperty("dates");
      expect(exportedState().progress).not.toHaveProperty("legacyDates");
    },
  );

  it("still replaces local progress when restoring an old backup", () => {
    const backup = legacyBackup(3);
    userState.toggleAlmanacItem("stone" as ItemId);

    expect(userState.restoreBackup(backup)).toStrictEqual({ ok: true });
    expect(exportedState().progress.almanac).toStrictEqual(["inn_menu", "turnip"]);
  });

  it("hydrates the old almanac under the current version", async () => {
    await openLegacyStorage();

    expect(exportedState()).toMatchObject({
      progress: { almanac: ["inn_menu", "turnip"] },
      version: CURRENT_SERIALIZATION_VERSION,
    });
  });

  it("writes the migrated almanac & reloads without quarantine", async () => {
    const { storage, flush } = await openLegacyStorage();
    flushLegacyEdit(flush);
    const stored = readStored(storage, PROGRESS_STORAGE_KEY) as SerializedState;

    expect({
      almanac: stored.progress.almanac,
      version: stored.version,
    }).toStrictEqual({ almanac: ["inn_menu", "turnip"], version: CURRENT_SERIALIZATION_VERSION });
    expect(stored.progress).not.toHaveProperty("dates");

    userState.loadFromStorage();

    expect(exportedState().progress.almanac).toStrictEqual(["inn_menu", "turnip"]);
    expect(storage.getItem(QUARANTINE_STORAGE_KEY)).toBeNull();
  });
});
