import { describe, expect, it } from "vitest";

import { progressOfExtraction } from "#lib/engine/import-save.js";
import type {
  ExtractedField,
  SaveExtraction,
  SaveFields,
} from "#lib/engine/import-save/extraction.js";
import { createDefaultProgress } from "#lib/engine/progress-fields.js";
import { applyAdditiveSave } from "#lib/engine/save-progress.js";
import { applySyncBundle } from "#lib/engine/sync-apply.js";
import { readProgressBlob } from "#lib/stores/progress-storage.js";
import { serializeFarmSwitch } from "#lib/stores/progress-storage/farm-switch-backup.js";
import type { FarmSwitchBackup } from "#lib/stores/progress-storage/farm-switch-backup.js";
import {
  emptyProgressHistory,
  emptyRetainedProgress,
} from "#lib/stores/progress-storage/loaded-progress.js";
import type {
  AdoptedProgress,
  LoadedProgress,
} from "#lib/stores/progress-storage/loaded-progress.js";
import { MIGRATIONS, migrateDocument } from "#lib/stores/progress-storage/migrations.js";
import type { StoredDocument } from "#lib/stores/progress-storage/migrations.js";
import type { IngressPolicy } from "#lib/stores/progress-storage/schemas.js";
import { serializeProgress, withoutDeviceLocal } from "#lib/stores/progress-storage/serialize.js";
import { requireKind } from "#lib/test-utils/require-kind.js";
import { CURRENT_SERIALIZATION_VERSION } from "#lib/types/user-progress.js";
import type { ProgressState } from "#lib/types/user-progress.js";

const FIXTURES = import.meta.glob<StoredDocument>("./progress-storage-fixtures/v*.json", {
  eager: true,
  import: "default",
});
const POLICIES: IngressPolicy[] = ["repair", "strict"];

const fixture = (version: number): StoredDocument => {
  const path = `./progress-storage-fixtures/v${version}.json`;
  if (!Object.hasOwn(FIXTURES, path)) {
    throw new Error(`Missing ${path}`);
  }
  return FIXTURES[path];
};

const readOk = (json: string, policy: IngressPolicy): AdoptedProgress => {
  const result = readProgressBlob(json, policy);
  if (result.kind !== "ok") {
    throw new Error(`Expected a readable blob, got ${result.kind}`);
  }
  return result.loaded;
};

const readStored = (stored: unknown, policy: IngressPolicy): AdoptedProgress =>
  readOk(JSON.stringify(stored), policy);

const extracted = <Value>(value: Value): ExtractedField<Value> => ({
  completeness: "complete",
  diagnostics: [],
  untracked: [],
  value,
});

// Use real game IDs so a strict restore must recognize every value as live progress.
const INCOMING = {
  almanac: new Set(["turnip"]),
  almanacRecipes: new Set(["basic_wood_chest"]),
  animalCosmetics: { chicken: new Set(["ribbon_red"]) },
  animals: { chicken: new Set(["red"]) },
  breakUpsDisabled: true,
  childChoice: "yes",
  cosmetics: new Set(["back_gear_ancient_witch_broom"]),
  hasUpperFloor: true,
  heartLevels: { balor: 4 },
  mineFloor: 20,
  mountAppearances: new Set(["mistmare"]),
  museum: new Set(["turnip"]),
  petCosmetics: new Set(["flower_crown"]),
  petSkins: new Set(["sapling"]),
  questStates: { repair_the_general_store: "completed" },
  reachedSeason: "fall",
  renown: 17,
  skillLevels: { farming: 7 },
  spells: new Set(["summon_rain"]),
  unlockedPerks: new Set(["museum_quality_one"]),
  villagerRelationships: { balor: "married" },
} satisfies Record<keyof ProgressState, unknown>;

const creationVersion = { major: 1, minor: 0, patch: 8, pre: null };
const farm = { creationVersion, saveNumber: "1315159680" };
const blank = () => ({
  farm,
  history: emptyProgressHistory(),
  progress: createDefaultProgress(),
});
const extraction: SaveExtraction = {
  day: { season: extracted("spring"), weather: extracted("calm") },
  diagnostics: [],
  fields: Object.fromEntries(
    Object.entries(INCOMING).map(([field, value]) => [field, extracted(value)]),
  ) as unknown as SaveFields,
  identity: { creationVersion: extracted(creationVersion), playtime: extracted(30) },
};

const applyFarmSave = () => {
  const outcome = applySyncBundle(blank(), { extraction, farm }, { fresh: blank() });
  return requireKind(outcome, "applied").result;
};

const importFarmSave = () => {
  const imported = blank();
  const { completed, playtime } = progressOfExtraction(extraction);
  const merge = applyAdditiveSave(
    { history: imported.history, progress: imported.progress },
    completed,
    playtime,
  );
  return { imported, merge };
};

const backUpFarmSave = (imported: ReturnType<typeof blank>) =>
  serializeProgress({
    ...imported,
    retained: emptyRetainedProgress(),
    worldState: { season: "spring", weather: "calm" },
  });

describe("every progress field", () => {
  it("applies a non-default value for every progress field during sync", () => {
    const synced = applyFarmSave();

    expect(synced.state.progress).toStrictEqual(INCOMING);
    expect(synced.differences).toHaveLength(Object.keys(INCOMING).length);
    expect(synced.differences.every(({ applied: wrote }) => wrote)).toBe(true);
  });

  it("imports the same progress fields & provenance as sync", () => {
    const { imported, merge } = importFarmSave();
    const synced = applyFarmSave();

    expect(merge.conflicts).toStrictEqual([]);
    expect(imported.progress).toStrictEqual(INCOMING);
    expect(imported.history.provenance).toStrictEqual(synced.state.history.provenance);
  });

  it("writes every imported field to the backup", () => {
    const { imported } = importFarmSave();
    const json = backUpFarmSave(imported);
    const stored = JSON.parse(json) as { progress: Record<string, unknown> };

    expect(Object.keys(stored.progress)).toStrictEqual([
      "lastSavePlaytime",
      ...[...Object.keys(INCOMING), "provenance", "resolutions"].toSorted(),
    ]);
  });

  it("restores every imported field & its history from backup", () => {
    const { imported } = importFarmSave();
    const json = backUpFarmSave(imported);
    const restored = readOk(json, "strict");
    // Storage backfills empty sets for every other animal.
    const { animalCosmetics, animals, ...restoredFields } = restored.progress;
    const { animalCosmetics: expectedCosmetics, animals: expectedAnimals, ...expected } = INCOMING;

    expect(animalCosmetics).toMatchObject(expectedCosmetics);
    expect(animals).toMatchObject(expectedAnimals);
    expect(restoredFields).toStrictEqual(expected);
    expect(restored.history).toStrictEqual(imported.history);
  });
});

const withVersion = (version: unknown): string =>
  JSON.stringify({ ...fixture(CURRENT_SERIALIZATION_VERSION), version });

/** The history the version 1 & 2 fixtures migrate to: every fact they hold, `unknown`. */
const MIGRATED_FIXTURE_HISTORY = {
  provenance: Object.fromEntries(
    [
      // A historical almanac ID is keyed as the canonical entry hydration stores it under.
      "almanac/animated_waterfall_v1",
      "almanac/item_from_a_later_update",
      "almanac/turnip",
      "almanacRecipes/basic_wood_chest",
      "animalCosmetics/animal_from_a_later_update/ribbon_red",
      "animalCosmetics/chicken/ribbon_red",
      "animals/chicken/red",
      "animals/chicken/variant_from_a_later_update",
      "childChoice",
      "cosmetics/back_gear_ancient_witch_broom",
      "hasUpperFloor",
      "heartLevels/balor",
      "heartLevels/villager_from_a_later_update",
      "mineFloor",
      "museum/turnip",
      "petCosmetics/flower_crown",
      "petSkins/sapling",
      "questStates/repair_the_general_store",
      "reachedSeason",
      "renown",
      "skillLevels/farming",
      "spells/summon_rain",
      "unlockedPerks/museum_quality_one",
      "villagerRelationships/balor",
    ].map((key) => [key, { source: "unknown" }]),
  ),
  resolutions: {},
};

describe("migration table", () => {
  it.each(POLICIES)("preserves a known day and leaves older clocks undated (%s)", (policy) => {
    const older = readStored(fixture(9), policy);

    expect(older.worldState.day).toBeUndefined();

    const dated = readStored(fixture(10), policy);

    expect(dated.worldState.day).toBe(17);
    expect(dated.worldState.year).toBeUndefined();
    expect(dated.worldState.saveDate).toBeUndefined();
    expect(readOk(serializeProgress(dated), policy).worldState).toStrictEqual(dated.worldState);
  });

  it.each(POLICIES)(
    "round-trips the clock and the original save date independently (%s)",
    (policy) => {
      const dated = readOk(JSON.stringify(fixture(11)), policy);

      expect(dated.worldState).toStrictEqual({
        day: 8,
        saveDate: { day: 2, season: "fall", year: 2 },
        season: "fall",
        weather: "calm",
        year: 2,
      });
      expect(readOk(serializeProgress(dated), policy).worldState).toStrictEqual(dated.worldState);
    },
  );

  it("has one contiguous step per version up to this build's", () => {
    const versions = Object.keys(MIGRATIONS).map(Number);

    expect(versions).toStrictEqual(
      Array.from({ length: CURRENT_SERIALIZATION_VERSION }, (_value, index) => index + 1),
    );
  });

  it("keeps a fixture for every version", () => {
    const fixtureVersions = Object.keys(FIXTURES)
      .map((path) => Number(/v(?<version>\d+)\.json$/u.exec(path)?.[1]))
      .toSorted((left, right) => left - right);

    expect(fixtureVersions).toStrictEqual(Object.keys(MIGRATIONS).map(Number));
  });

  it("keeps the launch format's step as the identity", () => {
    const document = fixture(1);

    expect(MIGRATIONS[1]?.(document)).toBe(document);
  });

  it("retires the row windows & the Completed switch in version 8", () => {
    const stored = fixture(7);
    const migrated = MIGRATIONS[8]?.({
      ...stored,
      availabilityWindows: ["now"],
      showCompleted: true,
    });

    expect(migrated).not.toHaveProperty("availabilityWindows");
    expect(migrated).not.toHaveProperty("showCompleted");
    expect(migrated).toHaveProperty("progress", stored.progress);
  });

  it.each(POLICIES)("keeps a version 7 blob's progress through version 8 (%s)", (policy) => {
    const before = readStored(fixture(7), policy);
    const after = readStored(fixture(8), policy);

    expect(serializeProgress(before)).toBe(serializeProgress(after));
  });

  it.each(POLICIES)("round-trips an unordered last save from version 7 (%s)", (policy) => {
    const loaded = readStored(fixture(7), policy);

    expect(loaded.history).toMatchObject({ lastSavePlaytime: 7200.5, lastSaveUnordered: true });
    expect(JSON.parse(serializeProgress(loaded))).toHaveProperty(
      "progress.lastSaveUnordered",
      true,
    );
    expect(readStored(fixture(6), policy).history).not.toHaveProperty("lastSaveUnordered");
  });

  it("drops a malformed unordered flag in hydration but rejects it in a backup", () => {
    const document = fixture(7) as { progress: Record<string, unknown> };
    const json = JSON.stringify({
      ...document,
      progress: { ...document.progress, lastSaveUnordered: "yes" },
    });

    expect(readOk(json, "repair").history).not.toHaveProperty("lastSaveUnordered");
    expect(readProgressBlob(json, "strict").kind).toBe("unreadable");
  });

  it("pins the retired-checklist format as version four", () => {
    expect(fixture(4)).not.toHaveProperty("progress.dates");
    expect(fixture(4)).toHaveProperty("progress.almanac", ["inn_menu", "turnip"]);
  });
});

describe("document migrations", () => {
  const chain = {
    1: (document: StoredDocument) => document,
    2: (document: StoredDocument) => ({ ...document, steps: ["2"] }),
    3: (document: StoredDocument) => ({
      ...document,
      steps: [...(document.steps as string[]), "3"],
    }),
  };

  it("runs every step after the stored version, in order, stamping each result", () => {
    expect(migrateDocument({ version: 1 }, 1, { migrations: chain, to: 3 })).toStrictEqual({
      steps: ["2", "3"],
      version: 3,
    });
    expect(
      migrateDocument({ steps: ["2"], version: 2 }, 2, { migrations: chain, to: 3 }),
    ).toStrictEqual({
      steps: ["2", "3"],
      version: 3,
    });
  });

  it("leaves a current document as it is", () => {
    const document = { version: 3 };

    expect(migrateDocument(document, 3, { migrations: chain, to: 3 })).toBe(document);
  });

  it("throws on a gap in the chain", () => {
    expect(() =>
      migrateDocument({ version: 1 }, 1, { migrations: { 1: chain[1], 3: chain[3] }, to: 3 }),
    ).toThrow("No storage migration produces version 2");
  });
});

const quest = "repair_the_general_store";

const withQuest = (version: number, record: Record<string, unknown>) => {
  const stored = fixture(version) as { progress: Record<string, unknown> };
  return JSON.stringify({
    ...stored,
    progress: {
      ...stored.progress,
      provenance: { [`questStates/${quest}`]: record },
      questStates: { [quest]: "completed" },
    },
  });
};

describe("quest sources & malformed settings", () => {
  it.each(POLICIES)(
    "defaults older backups to enabled break-ups and round-trips v5 (%s)",
    (policy) => {
      for (const version of [1, 2, 3, 4]) {
        expect(readStored(fixture(version), policy).progress.breakUpsDisabled).toBe(false);
      }
      const loaded = readStored(fixture(5), policy);

      expect(loaded.progress.breakUpsDisabled).toBe(true);
      expect(readOk(serializeProgress(loaded), policy).progress.breakUpsDisabled).toBe(true);
    },
  );

  it.each(POLICIES)("round-trips a quest's obtained source (%s)", (policy) => {
    const record = { obtainedSource: "save", playtime: 5, source: "manual" };
    const loaded = readOk(withQuest(6, record), policy);

    expect(loaded.history.provenance[`questStates/${quest}`]).toStrictEqual(record);

    const written = serializeProgress(loaded);

    expect(readOk(written, policy).history.provenance[`questStates/${quest}`]).toStrictEqual(
      record,
    );
  });

  it.each(POLICIES)("adds no obtained source to a version 5 quest (%s)", (policy) => {
    const record = { playtime: 5, source: "save" };
    const loaded = readOk(withQuest(5, record), policy);

    expect(loaded.history.provenance[`questStates/${quest}`]).toStrictEqual(record);
    expect(JSON.parse(serializeProgress(loaded))).toMatchObject({
      version: CURRENT_SERIALIZATION_VERSION,
    });
  });

  it("drops a malformed obtained source's record in hydration but rejects it in a backup", () => {
    const json = withQuest(6, { obtainedSource: "stamp", source: "manual" });

    const { history, progress } = readOk(json, "repair");

    expect(history.provenance[`questStates/${quest}`]).toBeUndefined();
    expect(progress.questStates[quest as never]).toBe("completed");
    expect(readProgressBlob(json, "strict").kind).toBe("unreadable");
  });

  it("repairs an invalid setting during hydration but rejects it in a backup", () => {
    const stored = fixture(5) as { progress: Record<string, unknown> };
    const json = JSON.stringify({
      ...stored,
      progress: { ...stored.progress, breakUpsDisabled: "true" },
    });

    expect(readOk(json, "repair").progress.breakUpsDisabled).toBe(false);
    expect(readProgressBlob(json, "strict").kind).toBe("unreadable");
  });
});

describe("progress version migrations", () => {
  it.each(POLICIES)(
    "keeps married-plus-dating households when break-ups are disabled (%s)",
    (policy) => {
      const stored = fixture(5) as { progress: Record<string, unknown> };
      const json = JSON.stringify({
        ...stored,
        progress: {
          ...stored.progress,
          villagerRelationships: { adeline: "married", balor: "romantic" },
        },
      });

      expect(readOk(json, policy).progress.villagerRelationships).toStrictEqual({
        adeline: "married",
        balor: "romantic",
      });
    },
  );

  it.each(POLICIES)("migrates launch progress without inventing import history (%s)", (policy) => {
    const loaded = readStored(fixture(1), policy);

    expect(loaded.lastImport).toBeNull();
    expect(loaded.progress.renown).toBe(17);
  });

  it.each(POLICIES)("round-trips identity and display metadata (%s)", (policy) => {
    const loaded = readStored(fixture(2), policy);

    expect(loaded.lastImport).toStrictEqual(fixture(2).lastImport);
    expect(readOk(serializeProgress(loaded), policy).lastImport).toStrictEqual(loaded.lastImport);
  });

  it.each(POLICIES)("keeps a version 8 blob's progress through version 9 (%s)", (policy) => {
    const before = readStored(fixture(8), policy);
    const after = readStored(fixture(9), policy);

    expect(serializeProgress(before)).toBe(serializeProgress(after));
  });
});

describe("tracking lanes & import metadata", () => {
  describe("version 9's tracking lane", () => {
    const FOLLOWING = { key: "k".repeat(43), kind: "following" };
    const EMPTY_V8 = {
      ...fixture(8),
      progress: {
        ...(fixture(8).progress as object),
        almanac: [],
        breakUpsDisabled: false,
        provenance: {},
      },
    };

    it("puts a device that stored progress on the manual lane", () => {
      expect(readStored(fixture(8), "repair").local).toStrictEqual({
        trackingLane: "manual",
      });
    });

    it("puts a device with a sync lane on the sync lane", () => {
      const json = JSON.stringify({ ...fixture(8), local: { syncLane: FOLLOWING } });

      expect(readOk(json, "repair").local).toStrictEqual({
        syncLane: FOLLOWING,
        trackingLane: "sync",
      });
    });

    it("puts a following device on the sync lane even before its first save", () => {
      const json = JSON.stringify({ ...EMPTY_V8, local: { syncLane: FOLLOWING } });

      expect(readOk(json, "repair").local.trackingLane).toBe("sync");
    });

    it("leaves a device with nothing stored to choose its lane", () => {
      const { local } = readStored(EMPTY_V8, "repair");

      expect(local).not.toHaveProperty("trackingLane");
    });

    it("keeps the rest of the local section", () => {
      const pending = [{ mailboxId: "m".repeat(22), token: "t".repeat(43) }];
      const json = JSON.stringify({ ...fixture(8), local: { syncPendingRetires: pending } });

      expect(readOk(json, "repair").local).toStrictEqual({
        syncPendingRetires: pending,
        trackingLane: "manual",
      });
    });

    it("never brings a lane in with a restored backup", () => {
      expect(readStored(fixture(8), "strict").local).toStrictEqual({});
    });

    it("leaves a lane a version 9 build stored alone", () => {
      const json = JSON.stringify({ ...fixture(9), local: { trackingLane: "manual" } });

      expect(readOk(json, "repair").local).toStrictEqual({ trackingLane: "manual" });
    });
  });

  it("repairs invalid import metadata on hydration and rejects it in a backup", () => {
    const json = JSON.stringify({ ...fixture(2), lastImport: { importedAt: -1 } });

    expect(readOk(json, "repair").lastImport).toBeNull();
    expect(readProgressBlob(json, "strict").kind).toBe("unreadable");
  });
});

const importMetadata = (stored: StoredDocument) => stored.lastImport ?? null;

describe("history migrations", () => {
  it.each(POLICIES)("reads every version's fixture under the %s policy", (policy) => {
    for (const version of Object.keys(MIGRATIONS).map(Number)) {
      const loaded = readStored(fixture(version), policy);
      const written = JSON.parse(serializeProgress(loaded)) as StoredDocument;

      expect(written.version, `v${version}`).toBe(CURRENT_SERIALIZATION_VERSION);
    }
  });

  // Version 2 shipped (#188), so real players hold it as well as version 1.
  it.each([1, 2].flatMap((version) => POLICIES.map((policy) => [version, policy] as const)))(
    "marks every fact a version %i blob holds unknown (%s)",
    (version, policy) => {
      const stored = fixture(version);
      const loaded = readStored(stored, policy);

      expect(loaded.history).toStrictEqual(MIGRATED_FIXTURE_HISTORY);
      expect(loaded.lastImport).toStrictEqual(importMetadata(stored));

      const written = JSON.parse(serializeProgress(loaded)) as StoredDocument;

      expect(written).toMatchObject({
        lastImport: importMetadata(stored),
        progress: MIGRATED_FIXTURE_HISTORY,
        version: CURRENT_SERIALIZATION_VERSION,
      });
      expect(readStored(written, "strict").history).toStrictEqual(MIGRATED_FIXTURE_HISTORY);
    },
  );

  it.each(POLICIES)("reads version 3's history as stored (%s)", (policy) => {
    const stored = fixture(3) as { progress: Record<string, unknown> };
    const { history } = readStored(stored, policy);

    expect(history).toStrictEqual({
      lastSavePlaytime: stored.progress.lastSavePlaytime,
      provenance: stored.progress.provenance,
      resolutions: stored.progress.resolutions,
    });

    const written = JSON.parse(serializeProgress(readStored(stored, policy))) as {
      progress: Record<string, unknown>;
    };

    expect(written.progress).toMatchObject({
      lastSavePlaytime: stored.progress.lastSavePlaytime,
      provenance: stored.progress.provenance,
      resolutions: stored.progress.resolutions,
    });
  });

  it("drops malformed history entries on hydration but rejects them in a backup", () => {
    const stored = fixture(3) as { progress: Record<string, unknown> };
    const json = JSON.stringify({
      ...stored,
      progress: {
        ...stored.progress,
        lastSavePlaytime: -1,
        provenance: { mineFloor: { source: "guess" }, renown: { source: "manual" } },
        resolutions: { mineFloor: {}, renown: { saveValue: 3 } },
      },
    });

    expect(readProgressBlob(json, "strict").kind).toBe("unreadable");
    expect(readOk(json, "repair").history).toStrictEqual({
      provenance: { renown: { source: "manual" } },
      resolutions: { renown: { saveValue: 3 } },
    });
  });
});

describe("provenance inferred during migration", () => {
  it("keys a version 1 blob's levels only as hydration stores them", () => {
    const { progress } = fixture(1) as { progress: Record<string, unknown> };
    const json = JSON.stringify({
      ...fixture(1),
      progress: {
        ...progress,
        heartLevels: { balor: 0.5, villager_from_a_later_update: 0.5 },
        mineFloor: 0.5,
        renown: 0.5,
      },
    });
    // Strict restore refuses a fractional level for a known ID outright.
    const { history } = readOk(json, "repair");

    // Floored to zero, so the facts are at their default and have nothing to record.
    expect(history.provenance).not.toHaveProperty("heartLevels/balor");
    expect(history.provenance).not.toHaveProperty("mineFloor");
    expect(history.provenance).not.toHaveProperty("renown");
    // An unknown ID's level is retained as stored, so that fact is.
    expect(history.provenance).toHaveProperty("heartLevels/villager_from_a_later_update");
  });

  it("keys no fact for a version 1 value hydration repairs to its default", () => {
    const { progress } = fixture(1) as { progress: Record<string, unknown> };
    const json = JSON.stringify({
      ...fixture(1),
      progress: {
        ...progress,
        questStates: { repair_the_general_store: "bogus" },
        reachedSeason: "bogus",
        villagerRelationships: { balor: "bogus" },
      },
    });
    const { history } = readOk(json, "repair");

    expect(history.provenance).not.toHaveProperty("questStates/repair_the_general_store");
    expect(history.provenance).not.toHaveProperty("reachedSeason");
    expect(history.provenance).not.toHaveProperty("villagerRelationships/balor");
  });

  it.each([1, 2])(
    "records the relationships a marriage cascade sets as inferred (v%i)",
    (version) => {
      const { progress } = fixture(version) as { progress: Record<string, unknown> };
      const json = JSON.stringify({
        ...fixture(version),
        progress: { ...progress, villagerRelationships: { adeline: "romantic", balor: "married" } },
      });
      const { history, progress: loaded } = readOk(json, "repair");

      const platonic = Object.entries(loaded.villagerRelationships)
        .filter(([, relationship]) => relationship === "platonic")
        .map(([id]) => id);

      expect(platonic.length).toBeGreaterThan(0);

      for (const id of platonic) {
        expect(history.provenance).toHaveProperty(
          [`villagerRelationships/${id}`, "source"],
          "inferred",
        );
      }
    },
  );

  it("marks a version 1 blob's married villager unknown, beside the inferred cascade", () => {
    const { progress } = fixture(1) as { progress: Record<string, unknown> };
    const json = JSON.stringify({
      ...fixture(1),
      progress: { ...progress, villagerRelationships: { adeline: "romantic", balor: "married" } },
    });

    expect(readOk(json, "repair").history.provenance["villagerRelationships/balor"]).toStrictEqual({
      source: "unknown",
    });
  });
});

describe("almanac history keys", () => {
  it.each(POLICIES)("rekeys a historical almanac ID's history under its entry (%s)", (policy) => {
    const stored = fixture(3) as { progress: Record<string, unknown> };
    const json = JSON.stringify({
      ...stored,
      progress: {
        ...stored.progress,
        almanac: ["animated_waterfall_v2", "turnip"],
        provenance: {
          "almanac/animated_waterfall_v2": { source: "manual" },
          "almanac/turnip": { source: "save" },
          "almanac/turnip_from_a_later_update": { source: "manual" },
        },
        resolutions: { "almanac/animated_waterfall_v2": { saveValue: null } },
      },
    });
    const { history, progress } = readOk(json, policy);

    expect(progress.almanac).toStrictEqual(new Set(["animated_waterfall_v1", "turnip"]));
    expect(history.provenance).toStrictEqual({
      "almanac/animated_waterfall_v1": { source: "manual" },
      "almanac/turnip": { source: "save" },
      "almanac/turnip_from_a_later_update": { source: "manual" },
    });
    expect(history.resolutions).toStrictEqual({
      "almanac/animated_waterfall_v1": { saveValue: null },
    });
  });

  it("keeps an entry already under the canonical key over a member's", () => {
    const stored = fixture(3) as { progress: Record<string, unknown> };
    const json = JSON.stringify({
      ...stored,
      progress: {
        ...stored.progress,
        provenance: {
          "almanac/animated_waterfall_v1": { source: "save" },
          "almanac/animated_waterfall_v2": { source: "manual" },
        },
      },
    });

    expect(readOk(json, "repair").history.provenance).toMatchObject({
      "almanac/animated_waterfall_v1": { source: "save" },
    });
    expect(readOk(json, "repair").history.provenance).not.toHaveProperty(
      "almanac/animated_waterfall_v2",
    );
  });

  it.each([null, "x", 5])("drops a malformed history container (%j) on hydration only", (bad) => {
    const stored = fixture(3) as { progress: Record<string, unknown> };
    const json = JSON.stringify({
      ...stored,
      progress: { ...stored.progress, provenance: bad, resolutions: bad },
    });

    expect(readProgressBlob(json, "strict").kind).toBe("unreadable");

    const loaded = readOk(json, "repair");

    expect(loaded.history.provenance).toStrictEqual({});
    expect(loaded.history.resolutions).toStrictEqual({});
    expect(loaded.progress.renown).toBe(17);
  });
});

describe("version & lane validation", () => {
  it.each(POLICIES)("reports a newer version under the %s policy without reading it", (policy) => {
    const newer = CURRENT_SERIALIZATION_VERSION + 1;

    // A newer build may change any field, so even an unrecognizable body is reported as newer.
    expect(
      readProgressBlob(JSON.stringify({ progress: "reshaped", version: newer }), policy),
    ).toStrictEqual({ kind: "newer", version: newer });
  });

  it.each([
    ["missing", undefined],
    ["zero", 0],
    ["negative", -1],
    ["fractional", 1.5],
    ["text", "1"],
    ["null", null],
  ])("treats a %s version as unreadable", (_label, version) => {
    for (const policy of POLICIES) {
      expect([policy, readProgressBlob(withVersion(version), policy)]).toStrictEqual([
        policy,
        {
          error: "invalid-fields",
          kind: "unreadable",
        },
      ]);
    }
  });

  it.each([
    ["malformed JSON", "{not json"],
    ["a JSON string", '"progress"'],
    ["JSON null", "null"],
  ])("treats %s as malformed", (_label, json) => {
    expect(readProgressBlob(json, "repair")).toStrictEqual({
      error: "malformed-json",
      kind: "unreadable",
    });
  });
});

const retainedPerks = (loaded: LoadedProgress) => loaded.retained.lists.unlockedPerks ?? [];

describe("unknown IDs & retired fields", () => {
  it.each(POLICIES)("retains unknown IDs & writes them back under the %s policy", (policy) => {
    const loaded = readStored(fixture(1), policy);

    expect(loaded.progress.almanac).toStrictEqual(new Set(["turnip", "animated_waterfall_v1"]));
    expect(loaded.progress.heartLevels).toStrictEqual({ balor: 4 });
    expect(loaded.progress.animals).not.toHaveProperty("animal_from_a_later_update");
    expect(loaded.progress.animals).toHaveProperty("chicken", new Set(["red"]));

    const written = JSON.parse(serializeProgress(loaded)) as {
      progress: Record<string, unknown>;
    };

    expect(written.progress).toMatchObject({
      almanac: ["animated_waterfall_v1", "item_from_a_later_update", "turnip"],
      animalCosmetics: {
        animal_from_a_later_update: ["ribbon_red"],
        chicken: ["ribbon_red"],
      },
      animals: { chicken: ["red", "variant_from_a_later_update"] },
      heartLevels: { balor: 4, villager_from_a_later_update: 12 },
    });
  });

  it.each(POLICIES)("loads the Mistmare's perks as tracked perks under the %s policy", (policy) => {
    const stored = fixture(5) as { progress: Record<string, unknown> };
    const json = JSON.stringify({
      ...stored,
      progress: { ...stored.progress, unlockedPerks: ["harvest_horse", "horsepower", "nice_ride"] },
    });
    const loaded = readOk(json, policy);

    expect(loaded.progress.unlockedPerks).toStrictEqual(
      new Set(["harvest_horse", "horsepower", "nice_ride"]),
    );
    expect(retainedPerks(loaded)).toStrictEqual([]);
  });

  it("drops fields the format doesn't declare", () => {
    const loaded = readStored(fixture(1), "strict");

    expect(JSON.parse(serializeProgress(loaded))).not.toHaveProperty("showCompleted");
  });

  it.each(POLICIES)("drops known & unknown retired dates under the %s policy", (policy) => {
    const launch = fixture(1);
    const document = {
      ...launch,
      progress: { ...(launch.progress as StoredDocument), dates: ["inn_meal", "unmapped_date"] },
    };
    const loaded = readStored(document, policy);
    const written = serializeProgress(loaded);

    expect(JSON.parse(written)).not.toHaveProperty("progress.dates");
    expect(JSON.parse(written)).not.toHaveProperty("progress.legacyDates");
    expect(loaded.progress).not.toHaveProperty("dates");
    expect(loaded.progress.almanac).not.toContain("inn_menu");

    const reread = readOk(written, policy);

    expect(serializeProgress(reread)).toBe(written);
  });
});

describe("validating hydrated backups", () => {
  it("repairs malformed values on hydration but rejects them in a backup", () => {
    const document = fixture(CURRENT_SERIALIZATION_VERSION);
    const json = JSON.stringify({
      ...document,
      progress: { ...(document.progress as object), childChoice: "maybe", renown: "max" },
    });

    expect(readProgressBlob(json, "strict")).toStrictEqual({
      error: "invalid-fields",
      kind: "unreadable",
    });

    const repaired = readOk(json, "repair");

    expect(repaired.progress.childChoice).toBe("undeclared");
    expect(repaired.progress.renown).toBe(0);
  });

  it("writes hydrated progress back as a backup that restores", () => {
    const document = fixture(CURRENT_SERIALIZATION_VERSION);
    const progress = document.progress as Record<string, unknown>;
    const json = JSON.stringify({
      ...document,
      progress: {
        ...progress,
        // Known IDs out of this build's domain, which hydration clamps…
        heartLevels: { balor: 40.7, villager_from_a_later_update: 4.5 },
        mineFloor: 1e9,
        // …and unknown IDs, which it retains as stored.
        skillLevels: { farming: 3.2, skill_from_a_later_update: 150 },
      },
    });

    expect(readProgressBlob(json, "strict").kind).toBe("unreadable");

    const hydrated = readOk(json, "repair");
    const written = serializeProgress(hydrated);
    const restored = readOk(written, "strict");

    expect(JSON.parse(serializeProgress(restored))).toStrictEqual(JSON.parse(written));
    expect(JSON.parse(written)).toMatchObject({
      progress: {
        heartLevels: { balor: 10, villager_from_a_later_update: 4.5 },
        skillLevels: { farming: 3, skill_from_a_later_update: 150 },
      },
    });
  });

  it("keeps known IDs to this build's level domain in a backup", () => {
    const document = fixture(CURRENT_SERIALIZATION_VERSION);
    for (const levels of [{ heartLevels: { balor: 4.5 } }, { skillLevels: { farming: 1000 } }]) {
      const json = JSON.stringify({
        ...document,
        progress: { ...(document.progress as object), ...levels },
      });

      expect([levels, readProgressBlob(json, "strict")]).toStrictEqual([
        levels,
        { error: "invalid-fields", kind: "unreadable" },
      ]);
    }
  });
});

const currentFixture = (version = CURRENT_SERIALIZATION_VERSION): AdoptedProgress =>
  readStored(fixture(version), "repair");

const RECEIPT = { counter: 3, hash: "h".repeat(43) };
const switchFarm = () => {
  const outgoing = currentFixture();
  const next = readOk(serializeProgress({ ...currentFixture(), lastImport: null }), "repair");
  next.progress.almanac.clear();
  const earlier = { backup: { nested: true }, farmName: "Earlier farm" };
  const json = serializeFarmSwitch(next, outgoing, {
    local: {
      farmSwitchBackup: earlier,
      syncReceipt: RECEIPT,
    },
  });
  if (json === null) {
    throw new Error("Expected the switch to serialize");
  }
  return { json, next, outgoing };
};

const farmNameOf = (loaded: LoadedProgress) => loaded.lastImport?.farmName ?? null;

describe("serializing a farm switch", () => {
  it("writes the new farm & its receipt in the same document as the backup", () => {
    const { json, next } = switchFarm();
    const stored = readOk(json, "repair");

    expect(stored.progress.almanac.size).toBe(0);
    expect(stored.local.syncReceipt).toStrictEqual(RECEIPT);
    expect(withoutDeviceLocal(json)).toBe(serializeProgress(next));
  });

  it("backs up only the outgoing farm in the switch document", () => {
    const { json, outgoing } = switchFarm();
    const stored = readOk(json, "repair");

    const { backup, farmName } = stored.local.farmSwitchBackup as FarmSwitchBackup;

    expect(farmName).toBe(farmNameOf(outgoing));
    // The backup restores as the outgoing farm, & replaced the earlier one rather than nesting it.
    expect(backup).not.toHaveProperty("local");
    expect(JSON.stringify(backup)).not.toContain("Earlier farm");
    expect(readStored(backup, "strict").progress).toStrictEqual(outgoing.progress);
  });

  it("refuses the switch when the outgoing farm's backup wouldn't restore", () => {
    const outgoing = currentFixture();
    outgoing.progress.renown = Number.NaN;

    expect(serializeFarmSwitch(currentFixture(), outgoing, { local: {} })).toBeNull();
  });
});
