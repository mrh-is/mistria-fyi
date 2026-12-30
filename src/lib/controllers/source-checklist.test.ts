import { beforeEach, describe, expect, it } from "vitest";

import { trackerData } from "#lib/data/index.js";
import { animalNameId, getName } from "#lib/data/names.js";
import { CATEGORIES, CATEGORY_KEYS } from "#lib/engine/categories.js";
import { createProgressContext } from "#lib/engine/progress.js";
import { deriveProgressionState } from "#lib/engine/visibility.js";
import { projectSourceGroups } from "#lib/presentation/source-groups.js";
import type { SourceGroupRow, SourceSection } from "#lib/presentation/source-groups.js";
import { everythingSpriteRows } from "#lib/sprites/everything-sprites.js";
import { readProgressBlob } from "#lib/stores/progress-storage.js";
import { userState } from "#lib/stores/user-state.svelte.js";
import { requireFixture } from "#lib/test-utils/require-fixture.js";
import type { Source } from "#lib/types/acquisition.js";
import type { ItemId, QuestId } from "#lib/types/tracker-data.js";
import { recordEntries, recordKeys } from "#lib/utils/record.js";

import progressFixtures from "../../../scripts/fixtures/field-guide-progress.json";
import { buildSourceChecklist, projectSourceChecklist } from "./source-checklist.js";

const setUp = () => {
  userState.resetAll();
};

const sourceFacts = (rows: readonly SourceGroupRow[]) =>
  rows
    .map(({ completed, key, locked, obtainable, sources, spoilered, visibility }) => ({
      completed,
      key,
      locked,
      obtainable,
      sources,
      spoilered,
      visibility,
    }))
    .toSorted((left, right) => left.key.localeCompare(right.key));

const fixtureContext = (preset: "late-game" | "mid-game") => {
  const read = readProgressBlob(JSON.stringify(progressFixtures[preset]), "strict");
  if (read.kind !== "ok") {
    throw new Error(`Invalid progress fixture ${preset}`);
  }
  const { progress, worldState } = read.loaded;
  return createProgressContext(
    progress,
    deriveProgressionState(progress, trackerData, false),
    worldState,
  );
};

const lists = ({ rows }: SourceSection<ChecklistRow>, category: string, id: string): boolean =>
  rows.some(({ entry }) => entry.category === category && entry.id === id);

const isMadeAt = (source: Source, sectionId: string): boolean =>
  source.type === "recipe" &&
  sectionId === `crafting-${trackerData.recipes[source.recipeId].stationId}`;

describe("the source checklist: Home & Everything facts", () => {
  beforeEach(setUp);

  it("gives Home the same source facts as the localized Everything checklist", () => {
    const context = userState.progressContext;

    expect(sourceFacts(projectSourceChecklist(context))).toStrictEqual(
      sourceFacts(buildSourceChecklist(context, "en")),
    );
  });

  it.each(["mid-game", "late-game"] as const)("keeps Home counts aligned at %s", (preset) => {
    const context = fixtureContext(preset);

    expect(sourceFacts(projectSourceChecklist(context))).toStrictEqual(
      sourceFacts(buildSourceChecklist(context, "en")),
    );
  });
});

const fennelPlacements = () =>
  projectSourceGroups(
    buildSourceChecklist(userState.progressContext, "en"),
    userState.progressContext,
  )
    .flatMap((section) => section.rows)
    .filter(({ entry }) => entry.category === "quests" && entry.id === "request_for_fennel");

type ChecklistRow = ReturnType<typeof buildSourceChecklist>[number];

const isReinasCrystal = (row: ChecklistRow) =>
  row.id === "song_crystal_reinas_theme" && row.category === "almanac";

const hasReinasCrystal = (showSpoilers = false) =>
  buildSourceChecklist(userState.progressContext, "en", { showSpoilers }).some((row) =>
    isReinasCrystal(row),
  );

const isIncompleteBalorAlmanacRow = (row: ChecklistRow) =>
  row.category === "almanac" &&
  !row.completed &&
  row.sources.some((source) => source.type === "store" && source.storeId === "balor");

const isTurnip = (row: ChecklistRow) => row.category === "almanac" && row.id === "turnip";

describe("the source checklist: quest & item gates", () => {
  beforeEach(setUp);

  it("puts Josephine’s Chili Pepper request under Quests and the pepper under its store", () => {
    const context = userState.progressContext;
    const sections = projectSourceGroups(buildSourceChecklist(context, "en"), context);
    const questPlaces = sections.filter((section) =>
      lists(section, "quests", "request_for_chili_pepper"),
    );

    expect(questPlaces.map(({ group, id }) => [group, id])).toStrictEqual([
      ["quests", "quest-giver-josephine"],
    ]);
    expect(
      sections.filter((section) => lists(section, "almanac", "chili_pepper")).map(({ id }) => id),
    ).toContain("store-balor");
  });

  it("puts different crafted items at the same crafting station", () => {
    const context = userState.progressContext;
    const sections = projectSourceGroups(buildSourceChecklist(context, "en"), context);
    const crafting = sections.filter(({ group }) => group === "crafting");

    expect(crafting.length).toBeGreaterThan(1);
    expect(crafting.some(({ rows }) => rows.length > 1)).toBe(true);

    const misplaced = crafting.flatMap(({ id, rows }) =>
      rows.flatMap(({ sources }) => sources.filter((source) => !isMadeAt(source, id))),
    );

    expect(misplaced).toStrictEqual([]);
  });

  it("keeps quest start gates in every source placement", () => {
    const before = fennelPlacements();

    expect(before.length).toBeGreaterThan(0);
    expect(before.every(({ doable }) => !doable)).toBe(true);

    userState.toggleAlmanacItem("fennel" as ItemId);

    expect(fennelPlacements().some(({ doable }) => doable)).toBe(true);

    userState.toggleAlmanacItem("fennel" as ItemId);

    expect(fennelPlacements().every(({ doable }) => !doable)).toBe(true);
  });

  it("hides Song Crystals until the vendor introduction in Everything by source", () => {
    expect(hasReinasCrystal()).toBe(false);
    expect(hasReinasCrystal(true)).toBe(true);

    userState.setQuestState("upgrade_the_saturday_market_plaza" as QuestId, "completed");

    expect(hasReinasCrystal()).toBe(false);

    userState.setQuestState("meet_the_new_vendors" as QuestId, "completed");

    expect(hasReinasCrystal()).toBe(true);
  });
});

const findTierTwoAnimalVariant = () => {
  const fixture = recordEntries(trackerData.animals).find(
    ([, animal]) => animal.variantTiers.length > 2,
  );
  const requiredFixture = requireFixture(fixture, "No multi-tier animal fixture");
  const [animalId, animal] = requiredFixture;
  const [variantId] = recordKeys(animal.variantTiers[1]);
  const find = () =>
    buildSourceChecklist(userState.progressContext, "en", {
      showSpoilers: userState.state.showSpoilers,
    }).find((row) => row.id === `${animalId}/${variantId}`);
  return { animal, animalId, find, variantId };
};

const expectHiddenVariantContext = (
  animalId: ReturnType<typeof findTierTwoAnimalVariant>["animalId"],
  find: ReturnType<typeof findTierTwoAnimalVariant>["find"],
) => {
  const hidden = find();

  expect(hidden?.spoilered).toBe(true);
  expect(hidden?.subtitle).toContain(getName("animals", animalNameId(animalId, "core"), "en"));
  expect(hidden?.searchNames).toContain(getName("animals", animalNameId(animalId, "core"), "en"));

  const placement = projectSourceGroups(
    buildSourceChecklist(userState.progressContext, "en"),
    userState.progressContext,
  )
    .flatMap((section) => section.rows)
    .find(({ entry }) => entry.key === hidden?.key);

  expect(placement?.doable).toBe(false);
};

const expectVariantAfterEarlierDiscovery = ({
  animalId,
  animal,
  variantId,
  find,
}: ReturnType<typeof findTierTwoAnimalVariant>) => {
  userState.toggleShowSpoilers();
  userState.toggleAnimalVariant(animalId, recordKeys(animal.variantTiers[0])[0]);

  expect(find()?.spoilered).toBe(false);

  userState.toggleAnimalVariant(animalId, variantId);

  expect(find()?.spoilered).toBe(false);
};

describe("the source checklist: animal rows", () => {
  beforeEach(setUp);

  it("preserves variant discovery spoilers & species context outside the animal’s section", () => {
    const { animal, animalId, find, variantId } = findTierTwoAnimalVariant();
    expectHiddenVariantContext(animalId, find);

    userState.toggleShowSpoilers();

    expect(find()?.spoilered).toBe(false);

    expectVariantAfterEarlierDiscovery({ animal, animalId, find, variantId });
  });

  it("labels animal cosmetics with their localized species", () => {
    const fixture = recordEntries(trackerData.animals).find(
      ([, animal]) => recordKeys(animal.cosmetics).length > 0,
    );
    const requiredFixture = requireFixture(fixture, "No animal cosmetic fixture");
    const [animalId, animal] = requiredFixture;
    const [cosmeticId] = recordKeys(animal.cosmetics);
    const row = buildSourceChecklist(userState.progressContext, "en").find(
      (candidate) => candidate.id === `${animalId}/${cosmeticId}`,
    );

    expect(row?.subtitle).toContain(getName("animals", animalNameId(animalId, "core"), "en"));
  });
});

const buildChecklistForCurrentProgress = () => {
  const rows = buildSourceChecklist(userState.progressContext, "en");
  return rows;
};

describe("the source checklist: completion & search", () => {
  beforeEach(setUp);

  it("projects every tracked category once per completion identity", () => {
    const rows = buildChecklistForCurrentProgress();

    expect(rows.length).toBeGreaterThan(1000);

    expect(new Set(rows.map((row) => row.key)).size).toBe(rows.length);

    expect(new Set(rows.map((row) => row.category))).toStrictEqual(
      new Set(["almanac", "museum", "recipes", "cosmetics", "animals", "quests", "mines"]),
    );
  });

  it("includes store, fishing, mine, & festival sources", () => {
    const rows = buildChecklistForCurrentProgress();

    const sections = projectSourceGroups(rows, userState.progressContext);

    expect(sections.find((section) => section.id === "store-balor")?.rows.length).toBeGreaterThan(
      0,
    );

    expect(sections.find((section) => section.id === "fish-ocean")?.rows.length).toBeGreaterThan(0);

    for (const { id } of trackerData.mines.biomes) {
      expect(sections.find((section) => section.id === `mine-${id}`)?.rows.length).toBeGreaterThan(
        0,
      );
    }

    expect(sections.some((section) => section.id.startsWith("festival-"))).toBe(true);
  });

  it("writes through the category’s existing toggle and returns an exact undo", () => {
    const rows = buildSourceChecklist(userState.progressContext, "en");
    const candidate = rows.find((row) => isIncompleteBalorAlmanacRow(row));

    expect(candidate).toBeDefined();

    const requiredCandidate = requireFixture(candidate, "Missing Balor fixture");
    const undo = requiredCandidate.toggle();
    const after = buildSourceChecklist(userState.progressContext, "en").find(
      (row) => row.key === requiredCandidate.key,
    );

    expect(after?.completed).toBe(true);

    undo();

    expect(
      buildSourceChecklist(userState.progressContext, "en").find(
        (row) => row.key === requiredCandidate.key,
      )?.completed,
    ).toBe(false);
  });

  it("carries an almanac row’s variant as its subtitle & a search term", () => {
    const rows = buildSourceChecklist(userState.progressContext, "en");

    expect(rows.find((row) => row.id === "animated_cloud_window_v1_oak")).toMatchObject({
      name: "Animated Clouds Window",
      searchTerms: ["Oak"],
      subtitle: "Oak",
    });

    const turnip = rows.find((row) => isTurnip(row));

    expect(turnip?.subtitle).toBeUndefined();
    expect(turnip?.searchTerms).toBeUndefined();
  });
});

const revealedChecklist = () =>
  buildSourceChecklist(userState.progressContext, "en", { showSpoilers: true });

describe("sprite coverage", () => {
  beforeEach(setUp);

  // A new row kind, or a new row of a kind without art, fails here until it gets a sprite or a
  // reasoned entry in `src/lib/sprites/no-art.ts`. The pipeline checks that each sprite exists.
  it("gives every Everything row a sprite or a no-art entry", () => {
    const gaps = revealedChecklist()
      .filter(({ art }) => !art)
      .map(({ id, reportCategory }) => `${reportCategory}:${id}`);

    expect(gaps).toStrictEqual([]);
  });

  it("lists the same rows the sprite report enumerates", () => {
    const report = new Set(everythingSpriteRows().map(({ id, kind }) => `${kind}:${id}`));
    const missing = revealedChecklist()
      // A craving row before marriage has a placeholder ID & no quest of its own.
      .filter(({ reportCategory }) => reportCategory !== "quest")
      .map(({ id, reportCategory }) => `${reportCategory}:${id}`)
      .filter((key) => !report.has(key));

    expect(missing).toStrictEqual([]);
  });

  it("pictures a cosmetic with its wardrobe icon & a recolored animal with the placeholder", () => {
    const all = revealedChecklist();
    const cosmetic = all.find(({ reportCategory }) => reportCategory === "cosmetic");

    expect(cosmetic?.art).toStrictEqual({
      kind: "sprite",
      sprite: { id: cosmetic?.id, kind: "cosmetics" },
    });
    expect(all.find(({ id }) => id === "alpaca/white")?.art).toMatchObject({ kind: "none" });
    expect(all.find(({ reportCategory }) => reportCategory === "quest")?.art).toMatchObject({
      kind: "none",
    });
  });
});

describe("source checklist categories", () => {
  beforeEach(setUp);

  it("lists rows for exactly the categories the registry marks as sourced", () => {
    const listed = new Set(
      buildSourceChecklist(userState.progressContext, "en", { showSpoilers: true }).map(
        ({ category }) => category,
      ),
    );

    expect([...listed].toSorted()).toStrictEqual(
      CATEGORY_KEYS.filter((key) => CATEGORIES[key].sourced).toSorted(),
    );
  });
});
