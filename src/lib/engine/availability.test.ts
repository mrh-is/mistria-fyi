import { describe, expect, it } from "vitest";

import type { AvailabilityCondition, Source } from "#lib/types/acquisition.js";
import type {
  PerkId,
  QuestId,
  Season,
  SkillId,
  StoreId,
  VillagerId,
  Weather,
} from "#lib/types/tracker-data.js";
import type { VisibilityCondition } from "#lib/types/visibility.js";
import type { NonEmptyArray } from "#lib/utils/record.js";

import {
  getDisplayBadges,
  getSourceDisclosure,
  isDoableToday,
  isRowShown,
  isSourceDoable,
} from "./availability.js";
import type { AvailabilityRow, DayContext } from "./availability.js";
import type { UserProgressionState } from "./visibility/conditions.js";

const repairQuest = "repair_the_general_store" as QuestId;

/** Real progression lists every quest; the fixture's only quest starts out of reach. */
const progression = (overrides: Partial<UserProgressionState> = {}): UserProgressionState => ({
  hasUpperFloor: false,
  heartLevels: {},
  isDating: false,
  knownVillagers: new Set(),
  marriedVillager: undefined,
  mineFloor: 0,
  questVisibility: { [repairQuest]: "unavailable" },
  reachedSeason: "spring",
  renown: 0,
  showSpoilers: false,
  skillLevels: {},
  unlockedPerks: new Set(),
  ...overrides,
});

const context = (
  season: Season = "spring",
  overrides: Partial<UserProgressionState> = {},
  weather: Weather = "calm",
): DayContext => ({ progressionState: progression(overrides), worldState: { season, weather } });

const spring = context();

const src = (availability?: AvailabilityCondition, visibility?: VisibilityCondition): Source => ({
  ...(availability ? { availability } : {}),
  ...(visibility ? { visibility } : {}),
  storeId: "test" as StoreId,
  type: "store",
});

const row = (sources: Source[], visibility?: VisibilityCondition): AvailabilityRow => ({
  sources,
  ...(visibility ? { visibility } : {}),
});

const seasonCondition = (seasons: NonEmptyArray<Season>): AvailabilityCondition => ({
  seasons,
  type: "season",
});
const weatherCondition = (weathers: Weather[]): AvailabilityCondition => ({
  type: "weather",
  weathers,
});
const timeCondition = (start: number, end: number): AvailabilityCondition => ({
  end,
  start,
  type: "time",
});
const allSeasonsCondition = seasonCondition(["spring", "summer", "fall", "winter"]);
const repairGate: AvailabilityCondition = {
  questId: repairQuest,
  state: "completed",
  type: "quest",
};
const repairVisibility: VisibilityCondition = { questId: repairQuest, type: "questCompleted" };

// ─── isSourceDoable ─────────────────────────────────────

const springSource = src(seasonCondition(["spring"]));
const winterSource = src(seasonCondition(["winter"]));

describe("isSourceDoable: disclosure & progress", () => {
  describe("rule 1: a locked source isn't doable", () => {
    it("classifies a source whose visibility is unmet as later", () => {
      expect(isSourceDoable(src(undefined, repairVisibility), spring)).toBe(false);
    });

    it("classifies a source with an unmet reveal gate as later", () => {
      const balor = src(
        { season: "summer", type: "reachedSeason" },
        { season: "summer", type: "reachedSeason" },
      );

      expect(isSourceDoable(balor, spring)).toBe(false);
      expect(isSourceDoable(balor, context("summer", { reachedSeason: "summer" }))).toBe(true);
    });

    it("stops applying once spoilers are shown", () => {
      const shown = context("spring", { showSpoilers: true });

      expect(isSourceDoable(src(undefined, repairVisibility), shown)).toBe(true);
    });

    it("still applies an unmet gate when spoilers are shown", () => {
      const shown = context("spring", { showSpoilers: true });

      expect(isSourceDoable(src(repairGate, repairVisibility), shown)).toBe(false);
    });
  });

  describe("source disclosure", () => {
    it("returns only visible sources and counts each hidden source independently", () => {
      const visible = src();
      const hidden = src(undefined, repairVisibility);

      expect(getSourceDisclosure([visible, hidden, hidden], spring.progressionState)).toStrictEqual(
        {
          hiddenCount: 2,
          visibleSources: [visible],
        },
      );
    });

    it("reveals hidden sources only when their own gate is met or spoilers are shown", () => {
      const hidden = src(undefined, repairVisibility);
      const repaired = context("spring", { questVisibility: { [repairQuest]: "completed" } });
      const spoilers = context("spring", { showSpoilers: true });

      expect(getSourceDisclosure([hidden], repaired.progressionState)).toStrictEqual({
        hiddenCount: 0,
        visibleSources: [hidden],
      });
      expect(getSourceDisclosure([hidden], spoilers.progressionState)).toStrictEqual({
        hiddenCount: 0,
        visibleSources: [hidden],
      });
    });
  });

  describe("rule 2: an unmet progress gate isn't doable", () => {
    const gates: [string, AvailabilityCondition, Partial<UserProgressionState>][] = [
      ["reachedSeason", { season: "summer", type: "reachedSeason" }, { reachedSeason: "summer" }],
      ["quest", repairGate, { questVisibility: { [repairQuest]: "completed" } }],
      [
        "heartLevel",
        { level: 4, type: "heartLevel", villagerId: "adeline" as VillagerId },
        { heartLevels: { ["adeline" as VillagerId]: 4 } },
      ],
      [
        "skillLevel",
        { level: 5, skillId: "fishing" as SkillId, type: "skillLevel" },
        { skillLevels: { ["fishing" as SkillId]: 5 } },
      ],
      ["mineFloor", { floor: 20, type: "mineFloor" }, { mineFloor: 20 }],
      [
        "perkUnlocked",
        { perkId: "green_thumb" as PerkId, type: "perkUnlocked" },
        { unlockedPerks: new Set(["green_thumb" as PerkId]) },
      ],
      ["hasUpperFloor", { type: "hasUpperFloor" }, { hasUpperFloor: true }],
      ["isDating", { type: "isDating" }, { isDating: true }],
    ];

    it.each(gates)(
      "classifies an unmet %s gate as later, and a met one as anytime",
      (_label, gate, met) => {
        expect(isSourceDoable(src(gate), spring)).toBe(false);
        expect(isSourceDoable(src(gate), context("spring", met))).toBe(true);
      },
    );

    it("treats an unrecorded skill or heart level as zero", () => {
      const fishing: AvailabilityCondition = {
        level: 1,
        skillId: "fishing" as SkillId,
        type: "skillLevel",
      };

      expect(isSourceDoable(src(fishing), context("spring", { skillLevels: {} }))).toBe(false);
    });

    it("treats a quest that is only available as an unmet completion gate", () => {
      const available = context("spring", { questVisibility: { [repairQuest]: "available" } });

      expect(isSourceDoable(src(repairGate), available)).toBe(false);
    });

    it("keeps a gated source with a met season window now", () => {
      const gated: AvailabilityCondition = {
        conditions: [seasonCondition(["spring"]), repairGate],
        type: "all",
      };
      const repaired = context("spring", { questVisibility: { [repairQuest]: "completed" } });

      expect(isSourceDoable(src(gated), repaired)).toBe(true);
      expect(isSourceDoable(src(gated), spring)).toBe(false);
    });

    it("counts a gate that only offers an alternative to a season as unrestricted once met", () => {
      const either: AvailabilityCondition = {
        conditions: [seasonCondition(["spring"]), { floor: 20, type: "mineFloor" }],
        type: "any",
      };

      expect(isSourceDoable(src(either), context("summer"))).toBe(false);
      expect(isSourceDoable(src(either), spring)).toBe(true);
      expect(isSourceDoable(src(either), context("summer", { mineFloor: 20 }))).toBe(true);
    });
  });
});

describe("isSourceDoable: season, weather, & time", () => {
  describe("ignored leaves never hide a met alternative to a season", () => {
    const springOrFloor: AvailabilityCondition = {
      conditions: [seasonCondition(["spring"]), { floor: 20, type: "mineFloor" }],
      type: "any",
    };
    const ignored: AvailabilityCondition[] = [
      timeCondition(1800, 2400),
      { predicate: "baby_is_due", type: "gamePredicate", value: true },
      { type: "dateUnlocked" },
    ];

    it.each(ignored)("classifies a met alternative alongside %o as anytime", (leaf) => {
      const condition: AvailabilityCondition = { conditions: [springOrFloor, leaf], type: "all" };

      expect(isSourceDoable(src(condition), context("winter", { mineFloor: 20 }))).toBe(true);
      expect(isSourceDoable(src(condition), spring)).toBe(true);
      expect(isSourceDoable(src(condition), context("winter"))).toBe(false);
    });
  });

  describe("gates the app can't evaluate count as met", () => {
    const unknowable: AvailabilityCondition[] = [
      { predicate: "baby_is_due", type: "gamePredicate", value: true },
      { type: "dateUnlocked" },
      { condition: { type: "dateUnlocked" }, type: "not" },
    ];

    it.each(unknowable)("never makes a %o source later", (gate) => {
      expect(isSourceDoable(src(gate), spring)).toBe(true);

      const seasonal: AvailabilityCondition = {
        conditions: [seasonCondition(["spring"]), gate],
        type: "all",
      };

      expect(isSourceDoable(src(seasonal), spring)).toBe(true);
    });
  });

  describe("rule 3: out of season or weather isn't doable", () => {
    it("classifies an out-of-season source as later", () => {
      expect(isSourceDoable(winterSource, spring)).toBe(false);
    });

    it("classifies an out-of-weather source as later", () => {
      const rainy = src(weatherCondition(["inclement"]));

      expect(isSourceDoable(rainy, spring)).toBe(false);
      expect(isSourceDoable(rainy, context("spring", {}, "inclement"))).toBe(true);
    });
  });

  describe("rule 4: in season or unrestricted is doable", () => {
    it("classifies a matching season as now", () => {
      expect(isSourceDoable(springSource, spring)).toBe(true);
    });

    it("classifies an unrestricted or all-season source as anytime", () => {
      expect(isSourceDoable(src(), spring)).toBe(true);
      expect(isSourceDoable(src(allSeasonsCondition), spring)).toBe(true);
    });
  });

  describe("time of day is never filtered on", () => {
    it("classifies a time-only source as anytime at any time", () => {
      const evening = src(timeCondition(1800, 2400));

      expect(isSourceDoable(evening, spring)).toBe(true);
    });

    it("lets a time window ride along with an in-season source", () => {
      const evening: AvailabilityCondition = {
        conditions: [seasonCondition(["spring"]), timeCondition(1800, 2400)],
        type: "all",
      };

      expect(isSourceDoable(src(evening), spring)).toBe(true);
    });
  });
});

// ─── isDoableToday ───────────────────────────────────────

describe(isDoableToday, () => {
  it("treats a row without sources as doable", () => {
    expect(isDoableToday(row([]), spring)).toBe(true);
  });

  it("never counts a locked row, whatever its sources", () => {
    const locked = row([src()], repairVisibility);

    expect(isDoableToday(locked, spring)).toBe(false);
    expect(isDoableToday(row([], repairVisibility), spring)).toBe(false);

    const shown = context("spring", { showSpoilers: true });

    expect(isDoableToday(locked, shown)).toBe(true);
  });

  it("is doable through any one source", () => {
    const anytime = src();
    const gated = src(repairGate);

    expect(isDoableToday(row([winterSource, anytime, springSource]), spring)).toBe(true);
    expect(isDoableToday(row([winterSource, anytime]), spring)).toBe(true);
    expect(isDoableToday(row([winterSource, gated]), spring)).toBe(false);
  });

  it("skips a locked source even when the row is unlocked", () => {
    const hidden = src(undefined, repairVisibility);

    expect(isDoableToday(row([hidden]), spring)).toBe(false);
    expect(isDoableToday(row([hidden, springSource]), spring)).toBe(true);
  });

  // The issue's worked examples. Balor sells Carrot after the General Store repair, a spoiler gate,
  // and growing it is a spring crop.
  describe("carrot", () => {
    const balor = src(repairGate, repairVisibility);
    const crop = springSource;
    const carrot = row([balor, crop]);
    const repaired = { questVisibility: { [repairQuest]: "completed" as const } };

    it.each([
      {
        balorDoable: false,
        cropDoable: true,
        ctx: context("spring"),
        label: "spring, store not repaired",
        rowDoable: true,
      },
      {
        balorDoable: false,
        cropDoable: false,
        ctx: context("summer"),
        label: "summer, store not repaired",
        rowDoable: false,
      },
      {
        balorDoable: true,
        cropDoable: false,
        ctx: context("summer", repaired),
        label: "summer, store repaired",
        rowDoable: true,
      },
    ])("$label", ({ ctx, balorDoable, cropDoable, rowDoable }) => {
      expect(isSourceDoable(balor, ctx)).toBe(balorDoable);
      expect(isSourceDoable(crop, ctx)).toBe(cropDoable);
      expect(isDoableToday(carrot, ctx)).toBe(rowDoable);
    });
  });

  // Balor sells Tomato from the first summer, which isn't a spoiler; it's a summer crop.
  describe("tomato", () => {
    const balor = src({ season: "summer", type: "reachedSeason" });
    const crop = src(seasonCondition(["summer"]));
    const tomato = row([balor, crop]);

    it.each([
      {
        balorDoable: false,
        cropDoable: false,
        ctx: context("spring"),
        label: "spring, year 1",
        rowDoable: false,
      },
      {
        balorDoable: true,
        cropDoable: true,
        ctx: context("summer", { reachedSeason: "summer" }),
        label: "summer",
        rowDoable: true,
      },
      {
        balorDoable: true,
        cropDoable: false,
        ctx: context("spring", { reachedSeason: "winter" }),
        label: "the next spring",
        rowDoable: true,
      },
    ])("$label", ({ ctx, balorDoable, cropDoable, rowDoable }) => {
      expect(isSourceDoable(balor, ctx)).toBe(balorDoable);
      expect(isSourceDoable(crop, ctx)).toBe(cropDoable);
      expect(isDoableToday(tomato, ctx)).toBe(rowDoable);
    });
  });
});

describe("isDoableToday with source filters", () => {
  const shop: Source = { ...src(), storeId: "shop" as StoreId, type: "store" };
  const springCatch = springSource;
  const onlyCatching = (source: Source): boolean => source === springCatch;

  it("counts a row only through the sources the filters show", () => {
    const ladybug = row([springCatch, shop]);

    expect(isDoableToday(ladybug, context("summer"))).toBe(true);
    expect(isDoableToday(ladybug, context("summer"), onlyCatching)).toBe(false);
    expect(isDoableToday(ladybug, context("spring"), onlyCatching)).toBe(true);
  });

  it("isn't doable when the filters show none of its sources", () => {
    expect(isDoableToday(row([shop]), spring, onlyCatching)).toBe(false);
  });

  it("keeps a row without sources doable under any filter", () => {
    expect(isDoableToday(row([]), spring, () => false)).toBe(true);
  });
});

describe(isRowShown, () => {
  it("shows a row with any shown source, or with none at all", () => {
    expect(isRowShown([src()], () => true)).toBe(true);
    expect(isRowShown([src()], () => false)).toBe(false);
    expect(isRowShown([], () => false)).toBe(true);
  });
});

describe(getDisplayBadges, () => {
  it("returns an empty object when no sources have availability conditions", () => {
    expect(getDisplayBadges([src(), src()])).toStrictEqual({});
  });

  it("extracts seasons, weathers, and time range from a single source", () => {
    const condition: AvailabilityCondition = {
      conditions: [seasonCondition(["spring"]), weatherCondition(["calm"]), timeCondition(6, 12)],
      type: "all",
    };

    expect(getDisplayBadges([src(condition)])).toStrictEqual({
      seasons: ["spring"],
      timeRange: [6, 12],
      weathers: ["calm"],
    });
  });

  it("merges badges across multiple sources, keeping the first found for each kind", () => {
    const sources = [springSource, winterSource];

    expect(getDisplayBadges(sources)).toStrictEqual({ seasons: ["spring"] });
  });
});
