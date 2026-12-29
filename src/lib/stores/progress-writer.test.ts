import { describe, expect, it } from "vitest";

import { trackerData } from "#lib/data/index.js";
import { createDefaultProgress } from "#lib/engine/progress-fields.js";
import type { DeviceLocalState } from "#lib/sync/lane-state.js";
import { requireKind } from "#lib/test-utils/require-kind.js";
import { CURRENT_SERIALIZATION_VERSION } from "#lib/types/user-progress.js";

import { planManualImport } from "./progress-import-write.js";
import { readProgressBlob } from "./progress-storage.js";
import { emptyProgressHistory, emptyRetainedProgress } from "./progress-storage/loaded-progress.js";
import { serializeStoredProgress } from "./progress-storage/serialize.js";
import { planReplacement, planStoredWrite } from "./progress-writer.js";

const progressJson = (renown: number, mineFloor: number, local: DeviceLocalState = {}): string =>
  serializeStoredProgress(
    {
      history: emptyProgressHistory(),
      progress: {
        ...createDefaultProgress(Set, Object.keys(trackerData.animals)),
        mineFloor,
        renown,
      },
      retained: emptyRetainedProgress(),
      worldState: { season: "spring", weather: "calm" },
    },
    local,
  );

const base = progressJson(2, 0);
const replacement = progressJson(4, 0);
const concurrent = progressJson(6, 20);
const unreadable = "{";
const newer = JSON.stringify({ version: CURRENT_SERIALIZATION_VERSION + 1 });

const rows = [
  {
    auto: { kind: "ready" },
    explicit: { kind: "ready" },
    mineFloor: 0,
    name: "unchanged",
    renown: 4,
    stored: base,
  },
  {
    auto: { kind: "ready" },
    explicit: { kind: "ready" },
    mineFloor: 0,
    name: "cleared",
    renown: 4,
    stored: null,
  },
  {
    auto: { kind: "adopt", newer: false, value: concurrent },
    explicit: { kind: "ready" },
    mineFloor: 20,
    name: "another tab's write",
    renown: 6,
    stored: concurrent,
  },
  {
    auto: { kind: "adopt", newer: false, value: unreadable },
    explicit: { kind: "preserve", value: unreadable },
    mineFloor: 0,
    name: "unreadable",
    renown: 4,
    stored: unreadable,
  },
];

const known = { known: base, liveLane: undefined };

describe("progress write decisions", () => {
  it.each(rows)("plans an automatic save against $name storage", ({ auto, stored }) => {
    expect(planStoredWrite("auto-save", stored, known)).toMatchObject(auto);
  });

  it.each(rows)("plans explicit writes against $name storage", ({ explicit, stored }) => {
    expect(planStoredWrite("replace", stored, known)).toMatchObject(explicit);
    expect(planStoredWrite("merge", stored, known)).toMatchObject(explicit);
  });

  it("plans the replacement once the adapter can write", () => {
    const restored = planReplacement(
      { dropReceipt: false, json: replacement, keepLocal: true },
      undefined,
    );

    expect(restored.json).toBe(replacement);
  });

  it.each(rows)(
    "plans an additive import against $name storage",
    ({ mineFloor, renown, stored }) => {
      const imported = planManualImport(
        { base, before: base, imported: { renown: 4 }, options: {} },
        stored,
      );

      expect(imported.kind).toBe("write");

      const written = requireKind(imported, "write");

      expect(readProgressBlob(written.json, "strict")).toMatchObject({
        kind: "ok",
        loaded: { progress: { mineFloor, renown } },
      });
    },
  );

  it.each(["auto-save", "merge", "replace", "local", "staged", "sync"] as const)(
    "adopts newer data without overwriting or quarantining it during %s",
    (mode) => {
      expect(planStoredWrite(mode, newer, { known: base, liveLane: undefined })).toStrictEqual({
        kind: "adopt",
        newer: true,
        value: newer,
      });
    },
  );

  it("blocks sync on unreadable data even though manual import can preserve it and proceed", () => {
    expect(planStoredWrite("sync", unreadable, { known: base, liveLane: undefined })).toStrictEqual(
      {
        kind: "quarantine",
        value: unreadable,
      },
    );
  });

  it("blocks an import while either the live or locked stored lane is syncing", () => {
    const lane = { key: "a".repeat(43), kind: "following" } as const;

    expect(planStoredWrite("merge", base, { known: base, liveLane: lane })).toStrictEqual({
      kind: "sync-active",
    });
    expect(
      planStoredWrite("merge", progressJson(6, 20, { syncLane: lane }), {
        known: base,
        liveLane: undefined,
      }),
    ).toStrictEqual({ kind: "sync-active" });
  });
});
