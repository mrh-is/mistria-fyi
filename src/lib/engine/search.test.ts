import { describe, expect, it } from "vitest";

import { trackerData, trackerIndex } from "#lib/data/index.js";
import { animalNameId, getName } from "#lib/data/names.js";
import { CATEGORY_DEFINITIONS } from "#lib/engine/categories.js";
import { recipeForItem, recipePlacements } from "#lib/engine/projections/recipes.js";
import { deriveProgressionState } from "#lib/engine/visibility.js";
import { makeCompletedState } from "#lib/test-utils/completed-state.js";
import { requireFixture } from "#lib/test-utils/require-fixture.js";
import type {
  ItemId,
  MountAppearanceId,
  PerkId,
  QuestId,
  RecipeId,
  Season,
  Weather,
} from "#lib/types/tracker-data.js";
import type { ProgressState } from "#lib/types/user-progress.js";
import { recordEntries } from "#lib/utils/record.js";

import { searchAllCategories } from "./search.js";
import type { SearchContext, SearchResult } from "./search.js";
import type { UserProgressionState } from "./visibility/conditions.js";

// ─── Helpers ───────────────────────────────────────────────────────

const defaultWorld: { season: Season; weather: Weather } = {
  season: "spring",
  weather: "calm",
};

const makeProgressionState = (
  overrides: Partial<UserProgressionState> = {},
): UserProgressionState => ({
  hasUpperFloor: false,
  heartLevels: {},
  isDating: false,
  knownVillagers: new Set(),
  marriedVillager: undefined,
  mineFloor: 0,
  questVisibility: {},
  reachedSeason: "spring" as const,
  renown: 0,
  showSpoilers: false,
  skillLevels: {},
  unlockedPerks: new Set(),
  ...overrides,
});

const museumOnlyFixture = () => {
  const canonicalIds = new Set(trackerIndex.almanacEntries.map((entry) => entry.itemIds[0]));
  for (const wing of Object.values(trackerData.museum)) {
    for (const set of Object.values(wing.sets)) {
      const otherIds = set.items.filter((itemId) => !canonicalIds.has(itemId));
      for (const itemId of otherIds) {
        const name = getName("items", itemId, "en");
        const result = search(name).find(
          (candidate) => candidate.category === "museum" && candidate.id === itemId,
        );
        if (result) {
          return { itemId, name, result };
        }
      }
    }
  }
  throw new Error("Expected tracker data to contain a searchable museum-only item");
};

/** An item that appears both as a canonical almanac entry and in a museum set. */
const overlappingFixture = () => {
  const canonicalIds = new Set(trackerIndex.almanacEntries.map((entry) => entry.itemIds[0]));
  for (const wing of Object.values(trackerData.museum)) {
    for (const set of Object.values(wing.sets)) {
      const canonicalSetIds = set.items.filter((itemId) => canonicalIds.has(itemId));
      for (const itemId of canonicalSetIds) {
        const name = getName("items", itemId, "en");
        const results = search(name);
        if (results.some(hasId("almanac", itemId))) {
          return { itemId, name };
        }
      }
    }
  }
  throw new Error("Expected tracker data to contain an item in both the almanac and the museum");
};

const hasName =
  (category: SearchResult["category"], name: string) =>
  (result: SearchResult): boolean =>
    result.category === category && result.name === name;

const hasId =
  (category: SearchResult["category"], id: string) =>
  (result: SearchResult): boolean =>
    result.category === category && result.id === id;

const lowerName = (result: SearchResult): string => (result.fullName ?? result.name).toLowerCase();

const isReinaSubstring = (result: SearchResult): boolean => !lowerName(result).startsWith("rei");

const isAdeSubstring = (name: string): boolean => name.includes("ade") && !name.startsWith("ade");

const isItemResult = (result: SearchResult): boolean =>
  result.category === "almanac" || result.category === "museum";

const itemResultsWithId =
  (id: string) =>
  (result: SearchResult): boolean =>
    isItemResult(result) && result.id === id;

const isUnpicturedCategory = (result: SearchResult): boolean =>
  !isItemResult(result) && result.category !== "recipes";

const picturedRecipe = (sprite: SearchResult["sprite"]) => {
  const item = sprite === undefined ? undefined : trackerData.items[sprite];
  return item && recipeForItem(item);
};

const namesOak = (result: SearchResult): boolean => result.name.toLowerCase().includes("oak");

const search = (query: string, completed?: Partial<ProgressState>) =>
  searchAllCategories(query, {
    completed: makeCompletedState(completed),
    locale: "en",
    progressionState: makeProgressionState({ showSpoilers: true }),
    worldState: defaultWorld,
  });

// ─── Empty & whitespace queries ────────────────────────────────────

describe("empty and whitespace queries", () => {
  it("returns empty for empty string", () => {
    expect(search("")).toStrictEqual([]);
  });

  it("returns empty for whitespace-only", () => {
    expect(search("   ")).toStrictEqual([]);
  });

  it("trims surrounding whitespace before matching", () => {
    const [[firstItemId]] = recordEntries(trackerData.items);
    const name = getName("items", firstItemId, "en");

    expect(search(`  ${name}  `)).toStrictEqual(search(name));
  });
});

// ─── Basic matching ────────────────────────────────────────────────

describe("spaces & hyphens", () => {
  it("finds a spaced name written as one word", () => {
    expect(search("flatheadcatfish").map(({ name }) => name)).toContain("Flathead Catfish");
  });

  it("returns nothing for a query of only separators", () => {
    expect(search(" - ")).toStrictEqual([]);
  });
});

describe("basic matching: names & categories", () => {
  it("finds items by name substring", () => {
    const [[firstItemId]] = recordEntries(trackerData.items);
    const firstItemName = getName("items", firstItemId, "en");
    const results = search(firstItemName);

    expect(results.length).toBeGreaterThan(0);
    expect(results.some((result) => result.name === firstItemName)).toBe(true);
  });

  it("is case-insensitive", () => {
    const [[firstItemId]] = recordEntries(trackerData.items);
    const firstItemName = getName("items", firstItemId, "en");
    const lower = search(firstItemName.toLowerCase());
    const upper = search(firstItemName.toUpperCase());

    expect(lower).toHaveLength(upper.length);
  });

  it("finds Villagers by name", () => {
    const [[villagerId]] = recordEntries(trackerData.villagers);
    const villagerName = getName("villagers", villagerId, "en");
    const results = search(villagerName);

    expect(results.some(hasName("villagers", villagerName))).toBe(true);
  });

  it("finds quests by name", () => {
    // "The Manor" is a known quest; search for its full name.
    const results = search("The Manor");
    const questResult = results.find(hasName("quests", "The Manor"));

    expect(questResult, "quest 'The Manor' should appear in results").toBeDefined();
  });

  it("finds cosmetics by name", () => {
    const [[cosmeticId]] = recordEntries(trackerData.cosmetics);
    const name = getName("cosmetics", cosmeticId, "en");
    const results = search(name);

    expect(results.some(hasName("cosmetics", name))).toBe(true);
  });

  it("finds an animal cosmetic by its full English name in another locale", () => {
    const [[animalId, animal]] = recordEntries(trackerData.animals);
    const [[cosmeticId]] = recordEntries(animal.cosmetics);
    const englishFullName = `${getName("animals", animalNameId(animalId, "core"), "en")} ${getName("animals", animalNameId(animalId, "cosmetics", cosmeticId), "en")}`;
    const results = searchAllCategories(englishFullName, {
      completed: makeCompletedState(),
      locale: "ja",
      progressionState: makeProgressionState({ showSpoilers: true }),
      worldState: defaultWorld,
    });

    expect(results.some(hasId("animals", `${animalId}:${cosmeticId}`))).toBe(true);
  });
});

describe("basic matching: localized names & merged rows", () => {
  it("matches a translated query across categories with localized result names", () => {
    // "ベジタブルスープ" (vegetable soup) is both an almanac item and a recipe in Japanese, so a
    // single non-English query must surface localized names from two categories at once.
    const results = searchAllCategories("ベジタブルスープ", {
      completed: makeCompletedState(),
      locale: "ja",
      progressionState: makeProgressionState({ showSpoilers: true }),
      worldState: defaultWorld,
    });

    const categories = new Set(results.map((result) => result.category));

    expect(categories.has("almanac")).toBe(true);
    expect(categories.has("recipes")).toBe(true);
    expect(results.every((result) => result.name === "ベジタブルスープ")).toBe(true);
  });

  it("finds a merged almanac row by a noncanonical member's name", () => {
    // Single & double beds share one recipe, so the game shows one row, named for the single bed.
    const results = search("Emerald Double Bed");

    expect(results).toContainEqual(
      expect.objectContaining({
        category: "almanac",
        id: "emerald_bed_v1",
        name: "Emerald Single Bed",
      }),
    );
  });

  it("finds same-named almanac rows by their variant, below name matches", () => {
    const oakWindow: Partial<SearchResult> = {
      category: "almanac",
      id: "animated_cloud_window_v1_oak",
      name: "Animated Clouds Window",
      subtitle: "Oak",
    };

    expect(search("oak window")).toContainEqual(expect.objectContaining(oakWindow));

    const results = search("oak");

    expect(results).toContainEqual(expect.objectContaining(oakWindow));

    const firstVariantOnly = results.findIndex((result) => !namesOak(result));

    expect(firstVariantOnly).toBeGreaterThan(0);
    expect(results.slice(firstVariantOnly).some((result) => namesOak(result))).toBe(false);
  });

  it("finds a merged almanac row by a noncanonical member's localized name", () => {
    const results = searchAllCategories(getName("items", "emerald_double_bed_v1" as ItemId, "ja"), {
      completed: makeCompletedState(),
      locale: "ja",
      progressionState: makeProgressionState({ showSpoilers: true }),
      worldState: defaultWorld,
    });

    expect(results.some(hasId("almanac", "emerald_bed_v1"))).toBe(true);
  });

  it("matches the English fallback term while reporting the localized name", () => {
    const results = searchAllCategories("Vegetable Soup", {
      completed: makeCompletedState(),
      locale: "ja",
      progressionState: makeProgressionState({ showSpoilers: true }),
      worldState: defaultWorld,
    });

    const recipe = results.find((result) => result.category === "recipes");

    expect(recipe?.name).toBe("ベジタブルスープ");
  });
});

describe("basic matching: query normalization", () => {
  it("matches a hiragana query against a katakana name", () => {
    const results = searchAllCategories("べじたぶるすーぷ", {
      completed: makeCompletedState(),
      locale: "ja",
      progressionState: makeProgressionState({ showSpoilers: true }),
      worldState: defaultWorld,
    });

    expect(results.some((result) => result.name === "ベジタブルスープ")).toBe(true);
  });

  it("matches full-width and accented input against an English name", () => {
    expect(search("ＴＨＥ ＭＡＮＯＲ").some((result) => result.name === "The Manor")).toBe(true);
    expect(search("Thé Mänor").some((result) => result.name === "The Manor")).toBe(true);
  });
});

// ─── Completion status ─────────────────────────────────────────────

describe("completion status", () => {
  it("marks completed items as completed", () => {
    const [[itemId]] = recordEntries(trackerData.items);
    const itemName = getName("items", itemId, "en");
    const results = search(itemName, { almanac: new Set([itemId]) });
    const match = results.find(hasName("almanac", itemName));

    expect(match?.completed).toBe(true);
  });

  it("marks incomplete items as not completed", () => {
    const [[itemId]] = recordEntries(trackerData.items);
    const itemName = getName("items", itemId, "en");
    const results = search(itemName);
    const match = results.find(hasName("almanac", itemName));

    expect(match?.completed).toBe(false);
  });
});

// ─── Result ranking ────────────────────────────────────────────────

describe("result ranking", () => {
  it("ranks prefix matches before substring matches", () => {
    // "rei" prefix-matches Villager "Reina" and substring-matches "Song Crystal - Reina's Theme"
    const results = search("rei");

    expect(results.length).toBeGreaterThanOrEqual(2);

    const reina = results.find(hasId("villagers", "reina"));

    expect(reina, "Reina should appear in results").toBeDefined();

    const reinaIdx = results.indexOf(requireFixture(reina, "Expected the Reina result"));
    const substringBefore = results.slice(0, reinaIdx).filter((value) => isReinaSubstring(value));

    expect(
      substringBefore,
      "no substring-only match should rank above a prefix match",
    ).toHaveLength(0);

    const substringAfter = results.slice(reinaIdx + 1).filter((value) => isReinaSubstring(value));

    expect(
      substringAfter.length,
      "at least one substring-only match should follow the prefix match",
    ).toBeGreaterThan(0);
  });
});

// ─── Complete results ──────────────────────────────────────────────

describe("complete results", () => {
  it("returns every matching row, including matches beyond the old cap", () => {
    const expected = allResults().filter((result) => lowerName(result).includes("a"));
    const results = search("a");

    expect(expected.length).toBeGreaterThan(50);

    const resultKeys = new Set(results.map((result) => `${result.category}:${result.id}`));

    expect(
      expected.filter((result) => !resultKeys.has(`${result.category}:${result.id}`)),
    ).toStrictEqual([]);
    expect(resultKeys.size).toBe(results.length);
  });
});

// ─── Cross-category ranking ────────────────────────────────────

describe("cross-category ranking", () => {
  it("includes later-category prefix matches for a broad query", () => {
    const results = searchAllCategories("a", {
      completed: makeCompletedState(),
      locale: "en",
      progressionState: makeProgressionState({ showSpoilers: true }),
      worldState: defaultWorld,
    });

    const categories = new Set(results.map((result) => result.category));

    expect(
      categories.size,
      "broad query should return results from more than one category",
    ).toBeGreaterThan(1);
  });

  it("ranks a later-category prefix match above an earlier-category substring match", () => {
    // "nor" prefix-matches Villager "Nora" (later category) and substring-matches
    // quest "The Manor" (earlier category). The prefix must outrank the substring.
    const results = search("nor");

    const nora = results.find(hasId("villagers", "nora"));

    expect(nora, "Nora should appear in results").toBeDefined();

    const manor = results.find((result) => result.name === "The Manor");

    expect(manor, "The Manor should appear as a substring match").toBeDefined();

    const noraIdx = results.indexOf(requireFixture(nora, "Expected the Nora result"));
    const manorIdx = results.indexOf(requireFixture(manor, "Expected The Manor result"));

    expect(noraIdx, "prefix match Nora should rank before substring match The Manor").toBeLessThan(
      manorIdx,
    );
  });

  it("breaks ties alphabetically within the same rank tier", () => {
    // "ade" also matches inside names. Alphabetical order applies within an availability tier.
    const results = search("ade");
    const tiers = [true, false].map((available) =>
      results
        .filter((result) => result.available === available)
        .map((value) => lowerName(value))
        .filter((value) => isAdeSubstring(value)),
    );

    expect(tiers.some((names) => names.length >= 2)).toBe(true);

    for (const names of tiers) {
      expect(names).toStrictEqual(names.toSorted((left, right) => left.localeCompare(right)));
    }
  });

  it("collects every category for a very broad query", () => {
    const results = searchAllCategories("e", {
      completed: makeCompletedState(),
      locale: "en",
      progressionState: makeProgressionState({ showSpoilers: true }),
      worldState: defaultWorld,
    });

    expect(results.length).toBeGreaterThan(50);

    const categories = new Set(results.map((result) => result.category));

    expect(
      categories.size,
      "results for a very broad query should span multiple categories after ranking",
    ).toBeGreaterThan(1);
  });
});

// ─── Cross-category coverage ───────────────────────────────────────

describe("cross-category coverage", () => {
  it("searches across multiple categories", () => {
    const results = searchAllCategories("e", {
      completed: makeCompletedState(),
      locale: "en",
      progressionState: makeProgressionState({ showSpoilers: true }),
      worldState: defaultWorld,
    });
    const categories = new Set(results.map((result) => result.category));

    expect(
      categories.size,
      "broad query should return results from multiple categories",
    ).toBeGreaterThan(1);
  });
});

// ─── SearchResult shape ────────────────────────────────────────────

describe("result shape", () => {
  it("every result has required fields", () => {
    const results = search("a");
    for (const result of results) {
      expect(result).toHaveProperty("id");
      expect(result).toHaveProperty("name");
      expect(result).toHaveProperty("category");
      expect(result).toHaveProperty("completed");
      expect(result).toHaveProperty("available");
    }
  });

  it("gives each result a string ID & name and boolean completion & availability", () => {
    const results = search("a");
    for (const result of results) {
      expect(result.id).toBeTypeOf("string");
      expect(result.name).toBeTypeOf("string");
      expect(result.completed).toBeTypeOf("boolean");
      expect(result.available).toBeTypeOf("boolean");
    }
  });
});

// ─── Recipe visibility ─────────────────────────────────────────────

describe("recipe visibility", () => {
  it("hides recipes gated by unmet visibility conditions", () => {
    const completed = makeCompletedState();
    const progression = deriveProgressionState(completed, trackerData, false);

    const results = searchAllCategories("Strawberry Shortcake", {
      completed,
      locale: "en",
      progressionState: progression,
      worldState: defaultWorld,
    });
    const recipeResults = results.filter((result) => result.category === "recipes");

    expect(recipeResults).toHaveLength(0);
  });

  it("shows recipes when visibility conditions are met", () => {
    const completed = makeCompletedState({
      questStates: { request_for_strawberries: "completed" },
    } as Partial<ProgressState>);
    const progression = deriveProgressionState(completed, trackerData, false);

    const results = searchAllCategories("Strawberry Shortcake", {
      completed,
      locale: "en",
      progressionState: progression,
      worldState: defaultWorld,
    });
    const recipeResults = results.filter((result) => result.category === "recipes");

    expect(recipeResults).toHaveLength(1);
    expect(recipeResults[0].name).toBe("Strawberry Shortcake");
  });

  it("shows recipes when showSpoilers is enabled", () => {
    const completed = makeCompletedState();
    const progression = deriveProgressionState(completed, trackerData, true);

    const results = searchAllCategories("Strawberry Shortcake", {
      completed,
      locale: "en",
      progressionState: progression,
      worldState: defaultWorld,
    });
    const recipeResults = results.filter((result) => result.category === "recipes");

    expect(recipeResults).toHaveLength(1);
    expect(recipeResults[0].name).toBe("Strawberry Shortcake");
  });

  it("marks recipe results as completed when in almanacRecipes", () => {
    const completed = makeCompletedState({
      almanacRecipes: new Set(["strawberry_shortcake" as RecipeId]),
      questStates: { request_for_strawberries: "completed" },
    } as Partial<ProgressState>);
    const progression = deriveProgressionState(completed, trackerData, false);

    const results = searchAllCategories("Strawberry Shortcake", {
      completed,
      locale: "en",
      progressionState: progression,
      worldState: defaultWorld,
    });
    const recipeResult = results.find((result) => result.category === "recipes");

    expect(recipeResult?.completed).toBe(true);
  });
});

// ─── Colorway deduplication ──────────────────────────────────────

describe("colorway deduplication", () => {
  it("produces one deduplicated result for a collapsed colorway group", () => {
    const results = search("Animated Waterfall");
    const almanacResults = results.filter(hasName("almanac", "Animated Waterfall"));

    expect(almanacResults).toHaveLength(1);
  });

  it("uses the canonical (alphabetically-first) ID", () => {
    const results = search("Animated Waterfall");
    const match = results.find(hasName("almanac", "Animated Waterfall"));

    expect(match?.id).toBe("animated_waterfall_v1");
  });

  it("marks the canonical entry complete when its canonical ID is in completed set", () => {
    const results = search("Animated Waterfall", {
      almanac: new Set(["animated_waterfall_v1" as never]),
    });
    const match = results.find(hasName("almanac", "Animated Waterfall"));

    expect(match?.completed).toBe(true);
  });
});

describe("multi-category almanac items", () => {
  it("produces one result when an item appears in multiple almanac categories", () => {
    const almanacResults = search("Spirula Shell").filter(hasName("almanac", "Spirula Shell"));

    expect(almanacResults).toHaveLength(1);
  });
});

// ─── Pregnancy quest filtering ────────────────────────────────────

describe("pregnancy quest filtering", () => {
  const pregnancyQuestIds = Object.values(trackerData.pregnancyQuestByVillager).filter(
    (id): id is QuestId => id !== undefined,
  );

  it("excludes individual pregnancy quests from search results", () => {
    for (const questId of pregnancyQuestIds) {
      const results = search(getName("quests", questId, "en"));
      const match = results.find(hasId("quests", questId));

      expect(match, `pregnancy quest ${questId} should not appear in search`).toBeUndefined();
    }
  });
});

// ─── Museum results ─────────────────────────────────────────────

describe("museum results", () => {
  it("returns museum category for museum-only items", () => {
    const { result } = museumOnlyFixture();

    expect(result.category).toBe("museum");
  });

  it("uses raw item ID (not prefixed) for museum results", () => {
    const { itemId, result } = museumOnlyFixture();

    expect(result.id).toBe(itemId);
    expect(result.id).not.toContain(":");
  });

  it("marks museum items as completed when in completed.museum", () => {
    const { itemId, name } = museumOnlyFixture();
    const museumMatch = search(name, { museum: new Set([itemId]) }).find(hasId("museum", itemId));

    expect(museumMatch).toBeDefined();
    expect(museumMatch?.completed).toBe(true);
  });
});

// ─── Overlapping almanac & museum results ───────────────────────

describe("items in both the almanac and the museum", () => {
  it("emits one almanac result and one museum result for the same item ID", () => {
    const { itemId, name } = overlappingFixture();
    const matches = search(name).filter(itemResultsWithId(itemId));

    expect(matches.map((result) => result.category).toSorted()).toStrictEqual([
      "almanac",
      "museum",
    ]);
  });

  it("reads completion for each result from its own namespace", () => {
    const { itemId, name } = overlappingFixture();

    const almanacOnly = search(name, { almanac: new Set([itemId]) });

    expect(almanacOnly.find(hasId("almanac", itemId))?.completed).toBe(true);
    expect(almanacOnly.find(hasId("museum", itemId))?.completed).toBe(false);

    const museumOnly = search(name, { museum: new Set([itemId]) });

    expect(museumOnly.find(hasId("almanac", itemId))?.completed).toBe(false);
    expect(museumOnly.find(hasId("museum", itemId))?.completed).toBe(true);
  });
});

// ─── Pet cosmetic & skin results ──────────────────────────────

describe("pet cosmetic and skin result IDs", () => {
  it("prefixes pet cosmetic IDs with 'pet-cosmetic:'", () => {
    const [[firstId]] = recordEntries(trackerData.pets.cosmetics);
    const results = search(getName("pets/cosmetic_sets", firstId, "en"));
    const match = results.find(hasId("animals", `pet-cosmetic:${firstId}`));

    expect(match).toBeDefined();
    expect(match?.id).toBe(`pet-cosmetic:${firstId}`);
  });

  it("finds a pet cosmetic and a quest by English name in another locale", () => {
    const [[cosmeticId]] = recordEntries(trackerData.pets.cosmetics);
    const [[questId]] = recordEntries(Object.values(trackerData.quests)[0]);
    for (const [category, id, name] of [
      ["animals", `pet-cosmetic:${cosmeticId}`, getName("pets/cosmetic_sets", cosmeticId, "en")],
      ["quests", questId, getName("quests", questId, "en")],
    ] as const) {
      const results = searchAllCategories(name, {
        completed: makeCompletedState(),
        locale: "ja",
        progressionState: makeProgressionState({ showSpoilers: true }),
        worldState: defaultWorld,
      });

      expect(results.some(hasId(category, id))).toBe(true);
    }
  });

  it("marks pet cosmetics as completed when in completed.petCosmetics", () => {
    const [[firstId]] = recordEntries(trackerData.pets.cosmetics);
    const results = search(getName("pets/cosmetic_sets", firstId, "en"), {
      petCosmetics: new Set([firstId]),
    });
    const match = results.find(hasId("animals", `pet-cosmetic:${firstId}`));

    expect(match?.completed).toBe(true);
  });

  it("prefixes pet skin IDs with 'pet-skin:'", () => {
    const [[firstId]] = recordEntries(trackerData.pets.skins);
    const results = search(getName("pets/skins", firstId, "en"));
    const match = results.find(hasId("animals", `pet-skin:${firstId}`));

    expect(match).toBeDefined();
    expect(match?.id).toBe(`pet-skin:${firstId}`);
  });

  it("marks pet skins as completed when in completed.petSkins", () => {
    const [[firstId]] = recordEntries(trackerData.pets.skins);
    const results = search(getName("pets/skins", firstId, "en"), {
      petSkins: new Set([firstId]),
    });
    const match = results.find(hasId("animals", `pet-skin:${firstId}`));

    expect(match?.completed).toBe(true);
  });

  it("finds mount appearances under 'mount-appearance:' and marks them completed", () => {
    const id = "giant_chicken_gold" as MountAppearanceId;
    const results = search(getName("mount", id, "en"), { mountAppearances: new Set([id]) });
    const match = results.find((result) => result.id === `mount-appearance:${id}`);

    expect(match).toMatchObject({ category: "animals", completed: true });
  });

  it("finds the Mistmare's perks under 'mount-perk:' and marks them completed", () => {
    const id = "horsepower" as PerkId;
    const results = search(getName("perks", id, "en"), {
      unlockedPerks: new Set([id]),
    });
    const match = results.find((result) => result.id === `mount-perk:${id}`);

    expect(match).toMatchObject({ category: "animals", completed: true });
  });
});

// ─── Result sprites ───────────────────────────────────────────────

/** Every result each provider can offer, with spoilers shown so no row is withheld. */
const allResults = (): SearchResult[] => {
  const context: SearchContext = {
    locale: "en",
    progressionState: makeProgressionState({ showSpoilers: true }),
    projectionContext: {
      progress: makeCompletedState(),
      progressionState: makeProgressionState({ showSpoilers: true }),
      worldState: defaultWorld,
    },
  };
  return CATEGORY_DEFINITIONS.flatMap(({ search: provider }) =>
    provider ? [...provider(context)].map((candidate) => candidate.result()) : [],
  );
};

describe("result sprites", () => {
  it("pictures almanac and museum results with their own item, available or not", () => {
    const results = allResults().filter((value) => isItemResult(value));

    expect(results.some((result) => !result.available)).toBe(true);

    for (const result of results) {
      expect(result.sprite, `${result.category} ${result.id}`).toBe(result.id);
    }
  });

  it("pictures each recipe the Recipes page lists with an item that recipe makes", () => {
    const listed = new Set(
      recipePlacements().flatMap(({ recipes }) => recipes.map(({ recipeId }) => recipeId)),
    );
    const recipes = allResults().filter((result) => result.category === "recipes");
    const pictured = recipes.filter((result) => listed.has(result.id as RecipeId));

    expect(pictured.length).toBeGreaterThan(0);

    for (const { id, sprite } of pictured) {
      expect(picturedRecipe(sprite), `recipe ${id}`).toBe(id);
    }
    for (const { id, sprite } of recipes.filter((result) => !pictured.includes(result))) {
      expect(sprite, `unlisted recipe ${id}`).toBeUndefined();
    }
  });

  it("pictures a recipe listed under two Recipes page sections with its one item", () => {
    // Basic wood appears under both Fish and Materials on the Recipes page.
    const wood = allResults().find(hasId("recipes", "basic_wood"));

    expect(wood?.sprite).toBe("basic_wood");
  });

  it("leaves results from categories without pictures unpictured", () => {
    const unpictured = allResults().filter((value) => isUnpicturedCategory(value));

    expect(unpictured.length).toBeGreaterThan(0);

    for (const result of unpictured) {
      expect(result.sprite, `${result.category} ${result.id}`).toBeUndefined();
    }
  });

  it("carries a recipe's sprite through the ranked search", () => {
    const shortcake = search("Strawberry Shortcake").find(
      (result) => result.category === "recipes",
    );

    expect(shortcake?.sprite).toBe("strawberry_shortcake");
  });
});
