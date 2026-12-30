import { describe, expect, it } from "vitest";

import { trackerData } from "#lib/data/index.js";
import { animalNameId, getName } from "#lib/data/names.js";
import { requireFixture } from "#lib/test-utils/require-fixture.js";
import type { Source } from "#lib/types/acquisition.js";
import type { TrackerData } from "#lib/types/tracker-data.js";
import { lookup, recordEntries, recordKeys, recordValues } from "#lib/utils/record.js";

// ─── Helpers ───────────────────────────────────────────────────────

const allSources = (entity: { sources: readonly Source[] }): readonly Source[] => entity.sources;

// ─── Structural presence ───────────────────────────────────────────

describe("tracker data structural presence", () => {
  const requiredKeys: (keyof TrackerData)[] = [
    "almanac",
    "animals",
    "categoryVisibility",
    "cosmetics",
    "festivals",
    "items",
    "mines",
    "museum",
    "villagers",
    "perkTierLevels",
    "pets",
    "quests",
    "recipes",
    "skills",
    "stores",
    "renown",
    "treasureChestTiers",
    "version",
  ];

  it.each(requiredKeys)('has "%s" key', (key) => {
    expect(trackerData).toHaveProperty(key);
  });

  it("has a version string", () => {
    expect(trackerData.version).toBeTypeOf("string");
    expect(trackerData.version.length).toBeGreaterThan(0);
  });
});

// ─── Non-empty collections ─────────────────────────────────────────

describe("non-empty collections", () => {
  it("has almanac categories", () => {
    expect(recordKeys(trackerData.almanac).length).toBeGreaterThan(0);
  });

  it.each(["cooked_dishes", "furniture"])(
    'has the "%s" almanac category used by the Mines depth chart',
    (category) => {
      expect(trackerData.almanac).toHaveProperty(category);
    },
  );

  it("has animals", () => {
    expect(recordKeys(trackerData.animals).length).toBeGreaterThan(0);
  });

  it("has cosmetics", () => {
    expect(recordKeys(trackerData.cosmetics).length).toBeGreaterThan(0);
  });

  it("has festivals", () => {
    expect(recordKeys(trackerData.festivals).length).toBeGreaterThan(0);
  });

  it("has items", () => {
    expect(recordKeys(trackerData.items).length).toBeGreaterThan(0);
  });
});

describe("non-empty collections: mines", () => {
  it("has mine biomes", () => {
    expect(trackerData.mines.biomes.length).toBeGreaterThan(0);
  });

  it("orders mine seals by floor, each inside the mines & broken by a tracked quest", () => {
    const { seals } = trackerData.mines;

    expect(seals.map(({ floor, id }) => [id, floor])).toStrictEqual([
      ["water", 20],
      ["earth", 40],
      ["fire", 60],
      ["ruins", 80],
      ["priestess", 90],
      ["final", 100],
    ]);

    const quests = new Set(Object.values(trackerData.quests).flatMap((kind) => Object.keys(kind)));
    for (const { questId } of seals) {
      expect(quests).toContain(questId);
    }
  });

  it("has mine spells", () => {
    expect(recordKeys(trackerData.mines.spells).length).toBeGreaterThan(0);
  });
});

describe("non-empty collections: progression", () => {
  it("has museum wings", () => {
    expect(recordKeys(trackerData.museum).length).toBeGreaterThan(0);
  });

  it("has Villagers", () => {
    expect(recordKeys(trackerData.villagers).length).toBeGreaterThan(0);
  });

  it("has recipes", () => {
    expect(recordKeys(trackerData.recipes).length).toBeGreaterThan(0);
  });

  it("has skills", () => {
    expect(recordKeys(trackerData.skills).length).toBeGreaterThan(0);
  });

  it("has stores", () => {
    expect(recordKeys(trackerData.stores).length).toBeGreaterThan(0);
  });

  it("has town ranks", () => {
    expect(trackerData.renown.townRanks.length).toBeGreaterThan(0);
  });

  it("has quest types with quests", () => {
    let totalQuests = 0;
    for (const questType of recordValues(trackerData.quests)) {
      totalQuests += recordKeys(questType).length;
    }

    expect(totalQuests).toBeGreaterThan(0);
  });
});

describe("localized structural contracts", () => {
  it("keeps item-derived display names out of tracker data", () => {
    for (const item of recordValues(trackerData.items)) {
      expect(item).not.toHaveProperty("name");
    }
    for (const recipe of recordValues(trackerData.recipes)) {
      expect(recipe).not.toHaveProperty("name");
    }
  });

  it("keeps derived names out of Almanac, pet skin, & chest tier data", () => {
    for (const category of recordValues(trackerData.almanac)) {
      for (const entry of category.items) {
        expect(entry).not.toHaveProperty("name");
      }
    }
    for (const skin of recordValues(trackerData.pets.skins)) {
      expect(skin).not.toHaveProperty("name");
    }
    for (const [tierId, tier] of recordEntries(trackerData.treasureChestTiers)) {
      expect(tier).not.toHaveProperty("name");
      expect(getName("treasure-chest-tiers", tierId, "en").length).toBeGreaterThan(0);
    }
  });
});

// ─── Source integrity ──────────────────────────────────────────────
/* oxlint-disable typescript/no-unnecessary-condition -- These tests validate runtime JSON,
   which is cast via `as unknown as TrackerData`. The type system says sources is always present,
   but these guards catch pipeline regressions. */

const hasSources = (entity: { sources: readonly unknown[] }): boolean =>
  Object.hasOwn(entity, "sources") && entity.sources.length > 0;

describe("source integrity", () => {
  it("uses the reviewed Void Herb source in generated data", () => {
    expect(trackerData.items["void_herb" as keyof typeof trackerData.items]?.sources).toStrictEqual(
      [
        {
          availability: {
            questId: "find_the_magic_key",
            state: "completed",
            type: "quest",
          },
          locationIds: ["mines"],
          type: "forage",
          visibility: { questId: "find_the_magic_key", type: "questAvailable" },
        },
      ],
    );
  });

  it("every item has at least one source", () => {
    const missing = recordEntries(trackerData.items)
      .filter(([, item]) => !hasSources(item))
      .map(([id]) => id);

    expect(missing, `Items without sources: ${missing.join(", ")}`).toStrictEqual([]);
  });

  it("every recipe has at least one source", () => {
    const missing = recordEntries(trackerData.recipes)
      .filter(([, recipe]) => !hasSources(recipe))
      .map(([id]) => id);

    expect(missing, `Recipes without sources: ${missing.join(", ")}`).toStrictEqual([]);
  });

  it("every cosmetic has at least one source", () => {
    const missing = recordEntries(trackerData.cosmetics)
      .filter(([, cosmetic]) => !hasSources(cosmetic))
      .map(([id]) => id);

    expect(missing, `Cosmetics without sources: ${missing.join(", ")}`).toStrictEqual([]);
  });

  it("most mine spells have at least one source", () => {
    const withSources = recordEntries(trackerData.mines.spells).filter(([, spell]) =>
      hasSources(spell),
    );

    expect(withSources.length).toBeGreaterThan(0);
  });
});

/* oxlint-enable typescript/no-unnecessary-condition */

// ─── Reference integrity ──────────────────────────────────────────

const referencesMissingVillager = (
  source: ReturnType<typeof allSources>[number],
  ids: ReadonlySet<string>,
): source is { villagerId: string } & typeof source =>
  "villagerId" in source && typeof source.villagerId === "string" && !ids.has(source.villagerId);

describe("reference integrity", () => {
  const itemIds = new Set(recordKeys(trackerData.items));
  const villagerIds = new Set(recordKeys(trackerData.villagers));
  const storeIds = new Set(recordKeys(trackerData.stores));

  it("almanac entries reference valid item IDs", () => {
    const invalid: string[] = [];
    for (const [catId, cat] of recordEntries(trackerData.almanac)) {
      for (const entry of cat.items) {
        const missing = entry.itemIds.filter((id) => !itemIds.has(id));
        invalid.push(...missing.map((memberId) => `${catId}/${memberId}`));
      }
    }

    expect(invalid, `Invalid almanac item refs: ${invalid.join(", ")}`).toStrictEqual([]);
  });

  it("museum wing sets reference valid item IDs", () => {
    const invalid: string[] = [];
    for (const [wingId, wing] of recordEntries(trackerData.museum)) {
      for (const [setId, set] of recordEntries(wing.sets)) {
        const missing = set.items.filter((id) => !itemIds.has(id));
        invalid.push(...missing.map((itemId) => `${wingId}/${setId}/${itemId}`));
      }
    }

    expect(invalid, `Invalid museum item refs: ${invalid.join(", ")}`).toStrictEqual([]);
  });

  it("store sources reference valid store IDs", () => {
    const invalid: string[] = [];
    for (const [itemId, item] of recordEntries(trackerData.items)) {
      const unknownStores = allSources(item)
        .filter((source) => source.type === "store")
        .filter(({ storeId }) => !storeIds.has(storeId));
      invalid.push(...unknownStores.map(({ storeId }) => `${itemId} → store ${storeId}`));
    }

    expect(invalid, `Invalid store refs: ${invalid.join(", ")}`).toStrictEqual([]);
  });

  it("references valid Villager IDs from every source that names a Villager", () => {
    const invalid: string[] = [];
    for (const [itemId, item] of recordEntries(trackerData.items)) {
      const unknownVillagers = allSources(item).filter((source) =>
        referencesMissingVillager(source, villagerIds),
      );
      invalid.push(
        ...unknownVillagers.map(({ villagerId }) => `${itemId} → villager ${villagerId}`),
      );
    }

    expect(invalid, `Invalid Villager refs in item sources: ${invalid.join(", ")}`).toStrictEqual(
      [],
    );
  });

  it("every fetch quest references a valid item", () => {
    const invalid = recordEntries(trackerData.quests.fetch)
      .filter(([, quest]) => lookup(trackerData.items, quest.itemId) === undefined)
      .map(([id, quest]) => `${id} → ${quest.itemId}`);

    expect(invalid, `Fetch quests referencing missing items: ${invalid.join(", ")}`).toStrictEqual(
      [],
    );
  });

  it("every heart quest references a valid Villager", () => {
    const invalid = recordEntries(trackerData.quests.heart)
      .filter(([, quest]) => lookup(trackerData.villagers, quest.villager) === undefined)
      .map(([id, quest]) => `${id} → ${quest.villager}`);

    expect(
      invalid,
      `Heart quests referencing missing Villagers: ${invalid.join(", ")}`,
    ).toStrictEqual([]);
  });

  it("every cooking quest references a valid recipe", () => {
    const invalid = recordEntries(trackerData.quests.cooking)
      .filter(([, quest]) => lookup(trackerData.recipes, quest.recipeId) === undefined)
      .map(([id, quest]) => `${id} → ${quest.recipeId}`);

    expect(
      invalid,
      `Cooking quests referencing missing recipes: ${invalid.join(", ")}`,
    ).toStrictEqual([]);
  });
});

// ─── No duplicate IDs ──────────────────────────────────────────────

describe("no duplicate IDs", () => {
  it("no duplicate item IDs", () => {
    const ids = recordKeys(trackerData.items);

    expect(ids).toHaveLength(new Set(ids).size);
  });

  it("no duplicate Villager IDs", () => {
    const ids = recordKeys(trackerData.villagers);

    expect(ids).toHaveLength(new Set(ids).size);
  });

  it("no duplicate recipe IDs", () => {
    const ids = recordKeys(trackerData.recipes);

    expect(ids).toHaveLength(new Set(ids).size);
  });

  it("no duplicate cosmetic IDs", () => {
    const ids = recordKeys(trackerData.cosmetics);

    expect(ids).toHaveLength(new Set(ids).size);
  });

  it("no duplicate quest IDs across quest types", () => {
    const allIds: string[] = [];
    for (const questType of recordValues(trackerData.quests)) {
      allIds.push(...recordKeys(questType));
    }
    const dupes = allIds.filter((id, index) => allIds.indexOf(id) !== index);

    expect(dupes, `Duplicate quest IDs: ${dupes.join(", ")}`).toStrictEqual([]);
  });

  it("no duplicate almanac canonical IDs within a category", () => {
    for (const [catId, cat] of recordEntries(trackerData.almanac)) {
      const canonicalIds = cat.items.map((entry) => entry.itemIds[0]);
      const dupes = canonicalIds.filter((id, index) => canonicalIds.indexOf(id) !== index);

      expect(
        dupes,
        `Duplicate canonical IDs in almanac/${catId}: ${dupes.join(", ")}`,
      ).toStrictEqual([]);
    }
  });

  it("no duplicate museum item IDs within a wing set", () => {
    for (const [wingId, wing] of recordEntries(trackerData.museum)) {
      for (const [setId, set] of recordEntries(wing.sets)) {
        const dupes = set.items.filter((id, index) => set.items.indexOf(id) !== index);

        expect(
          dupes,
          `Duplicate items in museum/${wingId}/${setId}: ${dupes.join(", ")}`,
        ).toStrictEqual([]);
      }
    }
  });
});

// ─── Town ranks ────────────────────────────────────────────────────

describe("town ranks", () => {
  it("has a reward for every level through the final rank", () => {
    const { rewards, townRanks } = trackerData.renown;

    expect(rewards).toHaveLength(
      requireFixture(townRanks.at(-1), "Missing final town rank").levels.end,
    );
  });

  it("ranks are in ascending order", () => {
    for (let index = 1; index < trackerData.renown.townRanks.length; index++) {
      expect(trackerData.renown.townRanks[index].levels.start).toBeGreaterThanOrEqual(
        trackerData.renown.townRanks[index - 1].levels.end,
      );
    }
  });

  it("every rank has a name", () => {
    for (const [index] of trackerData.renown.townRanks.entries()) {
      expect(getName("town-ranks", index.toString(), "en").length).toBeGreaterThan(0);
    }
  });

  it("first rank starts at 0 or 1", () => {
    expect(trackerData.renown.townRanks[0].levels.start).toBeLessThanOrEqual(1);
  });
});

// ─── Animals ───────────────────────────────────────────────────────

describe("animals structural integrity", () => {
  it("every animal has at least one variant tier", () => {
    for (const [id, animal] of recordEntries(trackerData.animals)) {
      expect(animal.variantTiers.length, `${id} has no variant tiers`).toBeGreaterThan(0);
    }
  });

  it("every animal has a name", () => {
    for (const [id] of recordEntries(trackerData.animals)) {
      expect(
        getName("animals", animalNameId(id, "core"), "en").length,
        `${id} has no name`,
      ).toBeGreaterThan(0);
    }
  });
});

// ─── Skills ────────────────────────────────────────────────────────

describe("skills structural integrity", () => {
  it("every skill has exactly 5 perk tiers", () => {
    for (const [, skill] of recordEntries(trackerData.skills)) {
      expect(skill.perkTiers).toHaveLength(5);
    }
  });

  it("perkTierLevels has exactly 5 entries", () => {
    expect(trackerData.perkTierLevels).toHaveLength(5);
  });

  it("perkTierLevels are in ascending order", () => {
    for (let index = 1; index < trackerData.perkTierLevels.length; index++) {
      expect(trackerData.perkTierLevels[index]).toBeGreaterThan(
        trackerData.perkTierLevels[index - 1],
      );
    }
  });
});

// ─── Mine biomes ───────────────────────────────────────────────────

describe("mine biomes structural integrity", () => {
  it("biome floors are in ascending order", () => {
    for (let index = 1; index < trackerData.mines.biomes.length; index++) {
      expect(trackerData.mines.biomes[index].floors.start).toBeGreaterThanOrEqual(
        trackerData.mines.biomes[index - 1].floors.end,
      );
    }
  });

  it("every biome has a name", () => {
    for (const biome of trackerData.mines.biomes) {
      expect(getName("mines", biome.id, "en").length).toBeGreaterThan(0);
    }
  });

  it("every biome has start < end for floor range", () => {
    for (const biome of trackerData.mines.biomes) {
      expect(biome.floors.end).toBeGreaterThan(biome.floors.start);
    }
  });
});

// ─── Festivals ─────────────────────────────────────────────────────

describe("festivals structural integrity", () => {
  const validSeasons = ["spring", "summer", "fall", "winter"];

  it("every festival has a valid season", () => {
    for (const [id, festival] of recordEntries(trackerData.festivals)) {
      expect(validSeasons, `${id} has invalid season: ${festival.date.season}`).toContain(
        festival.date.season,
      );
    }
  });

  it("every festival has a day between 1 and 28", () => {
    for (const [id, festival] of recordEntries(trackerData.festivals)) {
      expect(
        festival.date.day,
        `${id} has invalid day: ${festival.date.day}`,
      ).toBeGreaterThanOrEqual(1);
      expect(festival.date.day, `${id} has invalid day: ${festival.date.day}`).toBeLessThanOrEqual(
        28,
      );
    }
  });
});

// ─── Villagers ──────────────────────────────────────────────────────────

describe("villager structural integrity", () => {
  const validSeasons = ["spring", "summer", "fall", "winter"];

  it("every Villager has a birthday with valid season and day", () => {
    for (const [id, villager] of recordEntries(trackerData.villagers)) {
      expect(validSeasons, `${id} has invalid birthday season`).toContain(villager.birthday.season);
      expect(villager.birthday.day, `${id} birthday day`).toBeGreaterThanOrEqual(1);
      expect(villager.birthday.day, `${id} birthday day`).toBeLessThanOrEqual(28);
    }
  });

  it("every Villager has an English name in the generated locale chunk", () => {
    for (const id of recordKeys(trackerData.villagers)) {
      expect(getName("villagers", id, "en").length, `${id} has no name`).toBeGreaterThan(0);
    }
  });
});
