import { beforeEach, describe, expect, it } from "vitest";

import { userState } from "#lib/stores/user-state.svelte.js";
import type { Source } from "#lib/types/acquisition.js";
import type { Stateful } from "#lib/utils/mutable.js";

import { projectSourceGroups, sourceInstances } from "./source-groups.js";
import type { SourceGroupRow } from "./source-groups.js";

const source = (value: unknown): Source => value as Source;
const row = (key: string, sources: Source[], completed = false): Stateful<SourceGroupRow> => ({
  completed,
  key,
  obtainable: true,
  sources,
});

const setUp = () => {
  userState.resetAll();
};

describe("source instances", () => {
  beforeEach(setUp);

  it("splits locations and water types, and keeps named instances stable across facets", () => {
    expect(
      sourceInstances(source({ locationIds: ["beach", "narrows"], type: "forage" })).map(
        (section) => section.id,
      ),
    ).toStrictEqual(["forage-beach", "forage-narrows"]);
    expect(
      sourceInstances(source({ type: "fish", waterTypes: ["ocean", "river"] })).map(
        (instance) => instance.id,
      ),
    ).toStrictEqual(["fish-ocean", "fish-river"]);
    expect(
      sourceInstances(
        source({
          availability: { seasons: ["spring"], type: "season" },
          storeId: "balor",
          type: "store",
        }),
      )[0].id,
    ).toBe("store-balor");
    expect(
      sourceInstances(
        source({ bundleItemId: "scrolls", storeId: "balor", type: "scroll_bundle" }),
      )[0].id,
    ).toBe("store-balor");
    expect(sourceInstances(source({ biomeId: "upper", type: "mines_chest" }))[0].id).toBe(
      "mine-upper",
    );
  });

  it("keeps a letter dated by a festival with the other letters", () => {
    const letter = source({ festivalId: "shooting_star", type: "reach_day" });
    const activity = source({ festivalId: "shooting_star", type: "festival_activity" });

    expect(sourceInstances(letter)[0].group).toBe("progress");
    expect(sourceInstances(activity)[0].group).toBe("festivals");
  });
});

const seasonalStockRows = () => {
  const rows = [
    row("chair", [
      source({
        availability: { seasons: ["winter"], type: "season" },
        storeId: "balor",
        type: "store",
      }),
      source({
        availability: { seasons: ["fall"], type: "season" },
        storeId: "balor",
        type: "store",
      }),
      // Merri is gated in tracker data; keep this fixture focused on its seasonal availability.
      source({ storeId: "unlisted_store", type: "store" }),
    ]),
  ];
  return rows;
};

describe("source projection", () => {
  beforeEach(setUp);

  it("duplicates a row by source & deduplicates seasonal stock within one source", () => {
    const rows = seasonalStockRows();

    const sections = projectSourceGroups(rows, userState.progressContext);

    expect(sections.map((section) => section.id)).toStrictEqual([
      "store-balor",
      "store-unlisted_store",
    ]);
    expect(sections[0].rows).toHaveLength(1);
  });

  it("uses each source’s availability window", () => {
    const rows = seasonalStockRows();
    const sections = projectSourceGroups(rows, userState.progressContext);

    expect(sections[0].rows[0].doable).toBe(false);
    expect(sections[0].state).toBe("later");
    expect(sections[1].rows[0].doable).toBe(true);
    expect(sections[1].state).toBe("now");
  });

  it("counts a completed item in every source that lists it", () => {
    const rows = seasonalStockRows();

    rows[0].completed = true;

    expect(
      projectSourceGroups(rows, userState.progressContext).map((section) => [
        section.state,
        section.completed,
      ]),
    ).toStrictEqual([
      ["done", 1],
      ["done", 1],
    ]);
  });

  it("excludes unobtainable rows from counts and rollups", () => {
    const rows = [
      row("done", [source({ storeId: "balor", type: "store" })], true),
      { ...row("unobtainable", [source({ storeId: "balor", type: "store" })]), obtainable: false },
    ];
    const [section] = projectSourceGroups(rows, userState.progressContext);

    expect(section.total).toBe(1);
    expect(section.completed).toBe(1);
    expect(section.state).toBe("done");
  });

  it("does not make a row doable through a hidden store", () => {
    const [section] = projectSourceGroups(
      [row("secret stock", [source({ storeId: "merri", type: "store" })])],
      userState.progressContext,
    );

    expect(section.rows[0].doable).toBe(false);
    expect(section.spoilered).toBe(true);
    expect(section.total).toBe(0);
  });

  it("counts a fact at the visible places only, even if another place is hidden", () => {
    const sections = projectSourceGroups(
      [
        row(
          "chair",
          [
            source({ storeId: "balor", type: "store" }),
            source({ storeId: "merri", type: "store" }),
          ],
          true,
        ),
      ],
      userState.progressContext,
    );

    expect(sections.map(({ completed, id, total }) => ({ completed, id, total }))).toStrictEqual([
      { completed: 1, id: "store-balor", total: 1 },
      { completed: 0, id: "store-merri", total: 0 },
    ]);
  });

  it("keeps source spoilers independent of row spoilers and rolls hidden rows into Later", () => {
    const gate = { floor: 999, type: "mineFloor" } as const;
    const rows = [
      { ...row("secret", [source({ storeId: "balor", type: "store" })]), visibility: gate },
    ];
    const [section] = projectSourceGroups(rows, userState.progressContext);

    expect(section.spoilered).toBe(false);
    expect(section.state).toBe("later");

    const [hidden] = projectSourceGroups(
      [row("a", [source({ storeId: "balor", type: "store", visibility: gate })])],
      userState.progressContext,
    );

    expect(hidden.spoilered).toBe(true);
  });

  it("retains unsourced rows in Progress and scopes filters to the source section", () => {
    const rows = [
      row("quest", []),
      row("multi", [
        source({ storeId: "balor", type: "store" }),
        source({ type: "fish", waterTypes: ["ocean"] }),
      ]),
    ];
    const sections = projectSourceGroups(rows, userState.progressContext, {
      matchesSources: (sources) => sources.every((candidate) => candidate.type !== "store"),
    });

    expect(sections.map((section) => section.id)).toStrictEqual(["progress", "fish-ocean"]);
  });
});
