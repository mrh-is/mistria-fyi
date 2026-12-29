import { describe, expect, it } from "vitest";

import type { TrackerData } from "#lib/types/tracker-data.js";

import { skillPerkIds, trackedPerkIds } from "./perk-ids.js";

describe("trackedPerkIds", () => {
  it("lists every skill tier's perks, then the Mistmare's", () => {
    const data = {
      mount: {
        appearances: {},
        perks: { horsepower: { sources: [{ cost: 200, questId: "q", type: "horse_statue" }] } },
      },
      skills: {
        fishing: { perkTiers: [{ fishing_1: {} }, {}, {}, {}, { fishing_5: {} }] },
        mining: { perkTiers: [{ mining_1: {}, mining_2: {} }, {}, {}, {}, {}] },
      },
    } as unknown as Pick<TrackerData, "mount" | "skills">;

    expect(trackedPerkIds(data)).toStrictEqual([
      "fishing_1",
      "fishing_5",
      "mining_1",
      "mining_2",
      "horsepower",
    ]);
  });
});

describe("skillPerkIds", () => {
  it("lists only the skills' perks, which every perk-sourced reference names", () => {
    const data = {
      mount: {
        appearances: {},
        perks: { horsepower: { sources: [{ cost: 200, questId: "q", type: "horse_statue" }] } },
      },
      skills: { mining: { perkTiers: [{ mining_1: {} }, {}, {}, {}, { mining_5: {} }] } },
    } as unknown as Pick<TrackerData, "mount" | "skills">;

    expect(skillPerkIds(data)).toStrictEqual(["mining_1", "mining_5"]);
  });
});
