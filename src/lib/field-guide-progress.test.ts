import { readFile, writeFile } from "node:fs/promises";
import { basename, resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { extractSaveProgress, unpackSavFile } from "#lib/engine/import-save.js";
import { createDefaultProgress } from "#lib/engine/progress-fields.js";
import { readGameDate } from "#lib/engine/sync-freshness.js";
import { readProgressBlob } from "#lib/stores/progress-storage.js";
import {
  emptyProgressHistory,
  emptyRetainedProgress,
} from "#lib/stores/progress-storage/loaded-progress.js";
import { serializeProgress } from "#lib/stores/progress-storage/serialize.js";
import { requireFixture } from "#lib/test-utils/require-fixture.js";

// The same three snapshots used by the round-ten mockup. Verify the date because two
// files share a basename, and the current autosaves can be replaced in the shared folder.
const saves = {
  "day-one": {
    date: { day: 2, season: "spring", year: 1 },
    donations: 0,
    file: "v1.0.8/save/game-1720221376-autosave.sav",
  },
  "late-game": {
    date: { day: 4, season: "fall", year: 5 },
    donations: 408,
    file: "v1.0.8/save/game-1315159680-autosave.sav",
  },
  "mid-game": {
    date: { day: 13, season: "summer", year: 4 },
    donations: 350,
    file: "archive/Save file/game-1315159680-autosave.sav",
  },
} as const;

const fixtureFile = new URL("../../scripts/fixtures/field-guide-progress.json", import.meta.url);

type Preset = keyof typeof saves;

const exportPreset = async (preset: Preset): Promise<unknown> => {
  const { date, file } = saves[preset];
  const bytes = await readFile(resolve("pipeline/input", file));
  const bundle = await unpackSavFile(new File([bytes], basename(file)));

  // Two files share a basename, so the date says whether this is the right save.
  expect(readGameDate(bundle), `${preset}: ${file}`).toMatchObject(date);

  const { completed, day: worldDay } = extractSaveProgress(bundle);
  const serialized = serializeProgress({
    history: emptyProgressHistory(),
    progress: { ...createDefaultProgress(), ...completed },
    retained: emptyRetainedProgress(),
    worldState: {
      day: date.day,
      season: date.season,
      weather: requireFixture(worldDay.weather, `${preset}: unreadable weather in ${file}`),
    },
  });
  return JSON.parse(serialized) as unknown;
};

const presets = Object.keys(saves) as Preset[];

const readFixtures = async () =>
  JSON.parse(await readFile(fixtureFile, "utf8")) as Record<string, unknown>;

const loadPreset = async (preset: Preset) => {
  const fixtures = await readFixtures();
  const read = readProgressBlob(JSON.stringify(fixtures[preset]), "strict");
  if (read.kind !== "ok") {
    throw new Error(`Invalid ${preset} progress`);
  }
  return read.loaded;
};

type LoadedPreset = Awaited<ReturnType<typeof loadPreset>>;

/** Donations the app shows, plus any it kept without recognizing them. */
const donationCount = (
  progress: LoadedPreset["progress"],
  retained: LoadedPreset["retained"],
): number => progress.museum.size + (retained.lists.museum?.length ?? 0);

describe("field guide progress", () => {
  it.runIf(process.env.FIELD_GUIDE_REFRESH === "1")("refreshes the exports", async () => {
    const exports = await Promise.all(
      presets.map(async (preset) => [preset, await exportPreset(preset)] as const),
    );
    await writeFile(fixtureFile, `${JSON.stringify(Object.fromEntries(exports), undefined, 2)}\n`);

    expect(exports).toHaveLength(presets.length);
  });

  it("has one export for each preset", async () => {
    expect(Object.keys(await readFixtures()).toSorted()).toStrictEqual(presets.toSorted());
  });

  it.each(presets)("loads the %s export", async (preset) => {
    const { day, season } = saves[preset].date;
    const { lastImport, progress, retained, worldState } = await loadPreset(preset);

    expect(worldState).toMatchObject({ day, season });
    expect(lastImport).toBeNull();
    expect(donationCount(progress, retained)).toBe(saves[preset].donations);
  });
});
