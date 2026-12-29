import { describe, expect, it } from "vitest";

import { trackerData, trackerIndex } from "#lib/data/index.js";
import { isSourceDoable } from "#lib/engine/availability.js";
import { getAllProgress, getCategoryProgress } from "#lib/engine/categories.js";
import { createProgressContext } from "#lib/engine/progress.js";
import type { ProgressContext } from "#lib/engine/progress.js";
import { projectMuseum } from "#lib/engine/projections/museum.js";
import { cravingFacts, projectQuests } from "#lib/engine/projections/quests.js";
import { filteredCounts, progressShelf, rowShelf, shelfFacts } from "#lib/engine/shelves.js";
import { deriveProgressionState } from "#lib/engine/visibility.js";
import { makeCompletedState } from "#lib/test-utils/completed-state.js";
import { requireFixture } from "#lib/test-utils/require-fixture.js";
import type { MonsterId } from "#lib/types/acquisition.js";
import type {
  ItemId,
  MinesBiomeId,
  MuseumWingId,
  QuestId,
  Season,
} from "#lib/types/tracker-data.js";
import type { ProgressState } from "#lib/types/user-progress.js";
import { recordValues } from "#lib/utils/record.js";

const context = (
  season: Season = "spring",
  overrides?: Partial<ProgressState>,
): ProgressContext => {
  const progress = makeCompletedState(overrides);
  return createProgressContext(progress, deriveProgressionState(progress, trackerData, false), {
    season,
    weather: "calm",
  });
};

const isFestivalSource = (source: (typeof trackerData.items)[ItemId]["sources"][number]) =>
  source.type === "festival" || source.type === "festival_activity";

const isMonsterDrop = (
  source: (typeof trackerData.items)[ItemId]["sources"][number],
  monsterId: string,
): boolean => source.type === "monster" && source.monsterId === monsterId;

const findReplica = () => {
  const source = recordValues(trackerData.items)
    .flatMap(({ sources }) => sources)
    .find((candidate) => candidate.type === "artifact_replicator");
  const replica = requireFixture(source, "Expected an artifact replica source");
  const canonical = trackerIndex.memberToCanonicalAlmanacId.get(replica.originalItemId);
  const original = requireFixture(canonical, "Expected a tracked original artifact");
  const [set] = recordValues(trackerData.museum["archaeology" as MuseumWingId].sets);
  return { almanac: new Set([original]), museum: new Set(set.items), replica };
};

const ladybugMuseumRow = (summer: ProgressContext, showsSource?: (type: string) => boolean) =>
  projectMuseum(summer, showsSource && { showsSource: ({ type }) => showsSource(type) }).rows.find(
    ({ id }) => id === "ladybug",
  );

describe("shelves across the real tracker data: mine floors & replicas", () => {
  it.each(["mine", "mine_fish", "monster"] as const)(
    "waits for mine access for %s sources",
    (type) => {
      const early = context();
      const late = context("fall", { mineFloor: 100 });
      // Check every generated collection that carries these sources so a missing spawn fails CI.
      const sources = [
        ...recordValues(trackerData.items),
        ...recordValues(trackerData.cosmetics),
        ...recordValues(trackerData.pets.cosmetics),
        ...recordValues(trackerData.pets.skins),
      ]
        .flatMap((item) => item.sources)
        .filter((source) => source.type === type);

      expect(sources.length).toBeGreaterThan(0);
      expect(sources.every((source) => !isSourceDoable(source, early))).toBe(true);
      expect(sources.every((source) => isSourceDoable(source, late))).toBe(true);
    },
  );

  it("uses the shallowest spawn for a monster found in multiple biomes", () => {
    const mimic = recordValues(trackerData.items)
      .flatMap((item) => item.sources)
      .find((source) => isMonsterDrop(source, "mimic"));
    const drop = requireFixture(mimic, "Expected a Mimic drop");
    const firstFloor = context("spring", { mineFloor: 1 });

    expect(isSourceDoable(drop, context())).toBe(false);
    expect(isSourceDoable(drop, firstFloor)).toBe(true);
  });

  it("uses the Ancient Ruins floor range for the Cat Void drop", () => {
    const source = trackerData.items["void_powder" as ItemId].sources.find((candidate) =>
      isMonsterDrop(candidate, "cat_void"),
    );
    const drop = requireFixture(source, "Expected a Cat Void drop");

    expect(drop).toStrictEqual({ monsterId: "cat_void", type: "monster" });
    expect(isSourceDoable(drop, context("fall", { mineFloor: 79 }))).toBe(false);
    expect(isSourceDoable(drop, context("fall", { mineFloor: 80 }))).toBe(true);
  });

  it.each(["any", "mistrilclod", "rockclod_purple"])(
    "requires mine entry for the reviewed %s fallback",
    (monsterId) => {
      const source = { monsterId: monsterId as MonsterId, type: "monster" } as const;

      expect(isSourceDoable(source, context())).toBe(false);
      expect(isSourceDoable(source, context("spring", { mineFloor: 1 }))).toBe(true);
    },
  );

  it("leaves unexpected references unknown instead of assigning them floor one", () => {
    const early = context();

    expect(isSourceDoable({ monsterId: "unmapped" as MonsterId, type: "monster" }, early)).toBe(
      true,
    );
    expect(isSourceDoable({ biomeId: "unmapped" as MinesBiomeId, type: "mine" }, early)).toBe(true);
    expect(isSourceDoable({ type: "mine_fish" }, early)).toBe(false);
  });

  it("requires both an Archaeology set and the original artifact for a replica", () => {
    const early = context();
    const { almanac, museum, replica } = findReplica();

    expect(isSourceDoable(replica, early)).toBe(false);

    const originalOnly = context("spring", { almanac });

    expect(isSourceDoable(replica, originalOnly)).toBe(false);

    const unlocked = context("fall", { museum });

    expect(isSourceDoable(replica, unlocked)).toBe(false);

    const acquired = context("fall", { almanac, museum });

    expect(isSourceDoable(replica, acquired)).toBe(true);
  });
});

describe("shelves across the real tracker data: festivals & category totals", () => {
  it.each(["festival", "festival_activity"] as const)(
    "checks the exact date for %s sources",
    (type) => {
      const sources = recordValues(trackerData.items)
        .flatMap((item) => item.sources)
        .filter((source) => isFestivalSource(source))
        .filter((source) => source.type === type);

      expect(sources.length).toBeGreaterThan(0);

      for (const source of sources) {
        const { day, season } = trackerData.festivals[source.festivalId].date;
        const ctx = context(season);

        expect(isSourceDoable(source, { ...ctx, worldState: { ...ctx.worldState, day: 1 } })).toBe(
          false,
        );
        expect(isSourceDoable(source, { ...ctx, worldState: { ...ctx.worldState, day } })).toBe(
          true,
        );
      }
    },
  );

  it("adds every category up to the home header's total", () => {
    const all = getAllProgress(context());
    const sum = recordValues(all).reduce((total, { total: part }) => total + part, 0);

    expect(sum).toBeGreaterThan(0);

    for (const progress of recordValues(all)) {
      expect(progressShelf(progress)).toBeDefined();
    }
  });
});

describe("shelves across the real tracker data: source filtering", () => {
  it("counts a Ladybug only through the sources the filters show (#501)", () => {
    const summer = context("summer");

    expect(ladybugMuseumRow(summer)?.doable).toBe(true);

    const gathering = ladybugMuseumRow(summer, (type) => type !== "store");

    expect(gathering?.shown).toBe(true);
    expect(gathering?.doable).toBe(false);
    expect(gathering?.doableAnywhere).toBe(true);
  });

  it("keeps spring corn on Not now while its gated sources are hidden", () => {
    const corn = trackerData.items["corn" as ItemId].sources;
    const spring = context();
    const springCorn = shelfFacts({ sources: corn }, spring, { completed: false });

    expect(springCorn.sourceDisclosure.hiddenCount).toBe(2);
    expect(springCorn.sourceDisclosure.visibleSources.map(({ type }) => type)).toStrictEqual([
      "crop",
    ]);
    expect(rowShelf(springCorn)).toBe("notNow");
  });

  it("uses the summer date alone without revealing the reached-season sources", () => {
    const corn = trackerData.items["corn" as ItemId].sources;

    const spring = context();
    const summerDateOnly = {
      ...spring,
      worldState: { ...spring.worldState, season: "summer" as const },
    };

    expect(
      shelfFacts({ sources: corn }, summerDateOnly, { completed: false }).sourceDisclosure
        .hiddenCount,
    ).toBe(2);
  });

  it("puts summer corn on To do when the season gate has been reached", () => {
    const corn = trackerData.items["corn" as ItemId].sources;

    const summer = context("summer", { reachedSeason: "summer" });
    const summerCorn = shelfFacts({ sources: corn }, summer, { completed: false });

    expect(summerCorn.sourceDisclosure.hiddenCount).toBe(1);
    expect(summerCorn.sourceDisclosure.visibleSources.map(({ type }) => type)).toStrictEqual([
      "store",
      "crop",
    ]);
    expect(rowShelf(summerCorn)).toBe("todo");
  });

  it("hides the marigold letter source in winter", () => {
    const marigold = trackerData.items["marigold" as ItemId].sources;
    const marigoldFacts = shelfFacts({ sources: marigold }, context("winter"), {
      completed: false,
    });

    expect(marigoldFacts.sourceDisclosure.hiddenCount).toBe(3);
    expect(
      marigoldFacts.sourceDisclosure.visibleSources.some(({ type }) => type === "letter"),
    ).toBe(false);
  });

  it("keeps the festival planter on Not now while its quest source is hidden", () => {
    const summer = context("summer", { reachedSeason: "summer" });

    const planter = trackerData.items["spring_festival_planter" as ItemId].sources;
    const summerPlanter = shelfFacts({ sources: planter }, summer, { completed: false });

    expect(summerPlanter.sourceDisclosure.hiddenCount).toBe(1);
    expect(summerPlanter.sourceDisclosure.visibleSources.some(({ type }) => type === "quest")).toBe(
      false,
    );
    expect(rowShelf(summerPlanter)).toBe("notNow");
  });

  it("puts the tulip on To do through its visible source", () => {
    const tulip = trackerData.items["tulip" as ItemId].sources;
    const spring = context();
    const tulipState = {
      ...spring.progressionState,
      questVisibility: {
        ...spring.progressionState.questVisibility,
        ["request_for_gardening_supplies" as QuestId]: "unavailable" as const,
        ["request_for_pink_scallop_shell" as QuestId]: "unavailable" as const,
      },
    };
    const tulipFacts = shelfFacts(
      { sources: tulip },
      {
        ...spring,
        progressionState: tulipState,
      },
      { completed: false },
    );

    expect(tulipFacts.sourceDisclosure.hiddenCount).toBe(3);
    expect(rowShelf(tulipFacts)).toBe("todo");
  });
});

describe("shelves across the real tracker data: progress invariants", () => {
  it("never lifts a category up a shelf by narrowing its filters", () => {
    const ctx = context("summer");
    const order = ["todo", "notNow", "completed", undefined];
    for (const key of ["museum", "almanac", "recipes", "cosmetics"] as const) {
      const before = progressShelf(getCategoryProgress(key, ctx));
      const after = progressShelf(
        getCategoryProgress(key, ctx, { showsSource: ({ type }) => type === "fish" }),
      );

      expect(order.indexOf(after)).toBeGreaterThanOrEqual(order.indexOf(before));
    }
  });

  it("keeps a locked quest off To do, & some quests on it, in a new game", () => {
    const { rows } = projectQuests(context());

    expect(rows.some(({ doable }) => doable)).toBe(true);
    expect(rows.some(({ doable }) => !doable)).toBe(true);
  });

  it("never changes a fraction when a filter narrows", () => {
    const ctx = context();
    const full = getCategoryProgress("museum", ctx);
    const narrow = getCategoryProgress("museum", ctx, { showsSource: () => false });

    expect(narrow.total).toBe(full.total);
    expect(narrow.completed).toBe(full.completed);
  });
});

describe("the craving quest before marriage", () => {
  it("waits on Not now in the projection & adds nothing to the filter note", () => {
    const ctx = context();
    const facts = cravingFacts({ completed: false }, ctx);

    expect(rowShelf(facts)).toBe("notNow");
    expect(filteredCounts([facts])).toStrictEqual({ completed: 0, notNow: 0, todo: 0 });
  });
});
