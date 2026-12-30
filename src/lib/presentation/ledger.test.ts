import { describe, expect, it } from "vitest";

import type { DayContext } from "#lib/engine/availability.js";
import type { SourceSegment } from "#lib/sources/source-segments/segments.js";
import { userState } from "#lib/stores/user-state.svelte.js";
import type { Source } from "#lib/types/acquisition.js";

import {
  ledgerCellText,
  ledgerColumn,
  ledgerFirstPlace,
  ledgerPlacement,
  ledgerShelf,
} from "./ledger.js";

const springDay = (): DayContext => ({
  progressionState: userState.progressionState,
  worldState: { season: "spring", weather: "special" },
});

describe("ledger", () => {
  it("holds completed covered entries on Completed and uses the shown source for To do", () => {
    const day = springDay();
    const source: Source = { type: "fish" };
    const covered = ledgerPlacement([source], day, {
      completed: true,
      doable: true,
      spoilered: true,
    });
    const outstanding = ledgerPlacement([source], day, {
      completed: false,
      doable: true,
      spoilered: false,
    });

    expect(ledgerShelf(covered, () => false)).toBe("completed");
    expect(ledgerShelf(outstanding, () => true)).toBe("todo");
    expect(ledgerShelf(outstanding, () => false)).toBe("notNow");
  });

  it("checks for calm weather in a future season that cannot have today’s weather", () => {
    const day = springDay();
    const source: Source = {
      availability: {
        conditions: [
          { seasons: ["fall", "winter"], type: "season" },
          { type: "weather", weathers: ["calm"] },
        ],
        type: "all",
      },
      type: "fish",
    };
    const row = ledgerPlacement([source], day, {
      completed: false,
      doable: false,
      spoilered: false,
    });

    expect(row.seasonalSources).toStrictEqual([{ seasons: ["winter"], source }]);
  });

  it("writes a cell's text only when every part of the source is visible", () => {
    const condition = { floor: 20, type: "mineFloor" } as const;
    const segments: SourceSegment[] = ["Buy at ", { condition, unspoilered: ["Balor’s Wagon"] }];

    expect(ledgerCellText(["Dig up at an artifact dig site"], () => true)).toBe(
      "Dig up at an artifact dig site",
    );
    expect(ledgerCellText(segments, () => true)).toBe("Buy at Balor’s Wagon");
    expect(ledgerCellText(segments, () => false)).toBeUndefined();
    expect(ledgerCellText(["Buy at ", { spoilered: true }], () => true)).toBeUndefined();
  });

  it("uses the first named place available today and falls back in source order", () => {
    const unnamed: Source = { type: "default" };
    const pond: Source = { type: "fish" };
    const river: Source = { type: "dive" };
    const sources = [unnamed, pond, river];
    const names = new Map<Source, string>([
      [pond, "Pond"],
      [river, "River"],
    ]);
    const nameOf = (source: Source) => names.get(source);

    expect(ledgerFirstPlace(sources, (source) => source !== pond, nameOf)).toStrictEqual({
      name: "River",
      source: river,
    });
    expect(ledgerFirstPlace(sources, (source) => source === unnamed, nameOf)).toStrictEqual({
      name: "Pond",
      source: pond,
    });
  });

  it("gives category prices their own column and keeps Everything’s source families", () => {
    const well: Source = { cost: 100, type: "wishing_well" };

    expect(ledgerColumn(well, true)).toBe("price");
    expect(ledgerColumn(well, false)).toBe("offerings");
  });
});
