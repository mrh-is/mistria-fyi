import { fireEvent, screen, within } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";

import SearchResults from "#lib/components/search-results.svelte";
import { trackerData, trackerIndex } from "#lib/data/index.js";
import { getName } from "#lib/data/names.js";
import type {
  showQuestToast as questToast,
  showUndoToast as undoToast,
} from "#lib/effects/undo-toast.js";
import { searchAllCategories } from "#lib/engine/search.js";
import { userState } from "#lib/stores/user-state.svelte.js";
import { renderWithFeedback } from "#lib/test-utils/render-with-feedback.js";
import type { ItemId, QuestId, VillagerId } from "#lib/types/tracker-data.js";
import { recordEntries } from "#lib/utils/record.js";

const questState = (id: QuestId) => userState.state.progress.questStates[id] ?? "none";

const showUndoToast = vi.hoisted(() => vi.fn<typeof undoToast>());
const showQuestToast = vi.hoisted(() => vi.fn<typeof questToast>());

vi.mock(import("#lib/effects/undo-toast.js"), () => ({ showQuestToast, showUndoToast }));

const tearDown = () => {
  vi.restoreAllMocks();
  userState.resetAll();
  showUndoToast.mockReset();
  showQuestToast.mockReset();
};

describe("<SearchResults> category tags", () => {
  afterEach(tearDown);

  it("pairs each tag's category name with a decorative icon for narrow screens", () => {
    const { name } = overlappingFixture();

    renderWithFeedback(SearchResults, { locale: "en", query: name });

    for (const category of ["Almanac", "Museum"]) {
      const [tag] = screen.getAllByText(category, { selector: ".search-result__category-name" });
      const icon = tag.parentElement?.querySelector("svg");

      expect(icon).toHaveAttribute("aria-hidden", "true");
      expect(icon).toHaveClass("search-result__category-icon");
    }
  });
});

describe("<SearchResults> pictures", () => {
  afterEach(tearDown);

  it("pictures almanac and museum rows with their item under their category's accent", () => {
    const { id, name } = overlappingFixture();

    renderWithFeedback(SearchResults, { locale: "en", query: name });

    for (const [category, key] of [
      ["Almanac", "almanac"],
      ["Museum", "museum"],
    ] as const) {
      const slot = resultRow(category, name).querySelector("[data-sprite-slot]");

      expect(slot).toHaveAttribute("data-sprite-slot", "ready");
      expect(slot?.querySelector("image")?.getAttribute("href")).toContain(id);
      expect(slot?.closest<HTMLElement>("[style]")?.style.getPropertyValue("--primary")).toBe(
        `var(--color-category-${key})`,
      );
    }
  });

  it("pictures a villager row with the portrait the Villagers page shows", () => {
    // A loaded image, so the portrait isn't swapped for its fallback.
    vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(44);

    renderWithFeedback(SearchResults, { locale: "en", query: "Adeline" });

    const link = screen.getByRole("link", { name: /^Adeline relationship level/u });
    const portrait = link.querySelector("img");

    expect(portrait?.getAttribute("src")).toMatch(/\/sprites\/villagers\/adeline\.webp\?/u);
    expect(portrait).toHaveAttribute("alt", "");
    expect(portrait?.closest("[aria-hidden='true']")).not.toBeNull();
  });

  it("falls back to the villager's initial when the portrait can't load, as on their page", () => {
    vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(0);

    renderWithFeedback(SearchResults, { locale: "en", query: "Adeline" });

    const link = screen.getByRole("link", { name: /^Adeline relationship level/u });

    expect(link.querySelector("img")).toBeNull();
    expect(within(link).getByTestId("villager-portrait-fallback")).toHaveTextContent("A");
  });

  it("leaves a quest row unpictured, as on the Quests page", () => {
    const { name } = questFixture();

    renderWithFeedback(SearchResults, { locale: "en", query: name });

    expect(resultRow("Quests", name).querySelector("[data-sprite-slot]")).toBeNull();
  });
});

const checkQuestSearchResult = async () => {
  const { id, name } = questFixture();

  renderWithFeedback(SearchResults, { locale: "en", query: name });
  await fireEvent.click(rowToggle("Quests", name));
  return { id, name };
};

const expectSharedQuestToast = (
  name: string,
  nextState: "completed" | "none" | "obtained" | undefined,
) => {
  expect(showUndoToast).not.toHaveBeenCalled();

  const recipeMatcher: unknown = expect.any(Array);
  const undoMatcher: unknown = expect.any(Function);

  expect(showQuestToast).toHaveBeenCalledExactlyOnceWith(name, nextState, {
    locale: "en",
    newlyAdded: recipeMatcher,
    onUndo: undoMatcher,
  });
};

describe("<SearchResults> completion dispatch", () => {
  afterEach(tearDown);

  it("names the Almanac variant in search checkbox labels", async () => {
    userState.toggleShowSpoilers();
    const view = renderWithFeedback(SearchResults, { locale: "en", query: "oak window" });

    await expect(
      view.findByRole("button", { name: "Check Animated Clouds Window, Oak" }),
    ).resolves.toBeInTheDocument();
    expect(view.queryByRole("button", { name: "Check Animated Clouds Window" })).toBeNull();
  });

  it("links a villager result to its record instead of toggling hearts", () => {
    const id = "adeline" as VillagerId;
    userState.setHeartLevel(id, 9);

    renderWithFeedback(SearchResults, { locale: "en", query: "Adeline" });
    const link = screen.getByRole("link", { name: "Adeline relationship level, 9 of 10" });

    expect(link).toHaveAttribute("href", expect.stringMatching(/\/villagers#villager-adeline$/u));
    expect(screen.queryByRole("button", { name: "Check Adeline" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Uncheck Adeline" })).toBeNull();
    expect(userState.state.progress.heartLevels[id]).toBe(9);
  });

  it("reports a result under a stable category key, not its localized name", () => {
    const { name } = museumOnlyFixture();

    const { feedbackContext } = renderWithFeedback(SearchResults, { locale: "ja", query: name });

    const categories = [...feedbackContext.registrations.values()].map(({ category }) => category);

    expect(categories).toContain("museum-item");
    expect(categories.every((category) => /^[a-z]+(?:-[a-z]+)*$/u.test(category))).toBe(true);
  });

  it("toggles and undoes a museum result only in completed.museum", async () => {
    const { id, name } = museumOnlyFixture();
    const animalKeys = Object.keys(userState.state.progress.animalCosmetics);

    renderWithFeedback(SearchResults, { locale: "en", query: name });
    await fireEvent.click(screen.getByRole("button", { name: `Check ${name}` }));

    expect(userState.state.progress.museum.has(id)).toBe(true);
    expect(userState.state.progress.almanac.has(id)).toBe(false);
    expect(Object.keys(userState.state.progress.animalCosmetics)).toStrictEqual(animalKeys);

    undoLastToggle();

    expect(userState.state.progress.museum.has(id)).toBe(false);
  });

  it("toggles and undoes the almanac row of an overlapping item only in completed.almanac", async () => {
    const { id, name } = overlappingFixture();

    renderWithFeedback(SearchResults, { locale: "en", query: name });
    await fireEvent.click(rowToggle("Almanac", name));

    expect(userState.state.progress.almanac.has(id)).toBe(true);
    expect(userState.state.progress.museum.has(id)).toBe(false);

    undoLastToggle();

    expect(userState.state.progress.almanac.has(id)).toBe(false);
    expect(userState.state.progress.museum.has(id)).toBe(false);
  });

  it("toggles and undoes the museum row of an overlapping item only in completed.museum", async () => {
    const { id, name } = overlappingFixture();

    renderWithFeedback(SearchResults, { locale: "en", query: name });
    await fireEvent.click(rowToggle("Museum", name));

    expect(userState.state.progress.museum.has(id)).toBe(true);
    expect(userState.state.progress.almanac.has(id)).toBe(false);

    undoLastToggle();

    expect(userState.state.progress.museum.has(id)).toBe(false);
    expect(userState.state.progress.almanac.has(id)).toBe(false);
  });

  it("toggles and undoes a pet cosmetic without creating a bogus animal key", async () => {
    const [[id]] = recordEntries(trackerData.pets.cosmetics);
    const animalKeys = Object.keys(userState.state.progress.animalCosmetics);

    const name = getName("pets/cosmetic_sets", id, "en");
    renderWithFeedback(SearchResults, { locale: "en", query: name });
    await fireEvent.click(screen.getByRole("button", { name: `Check ${name}` }));

    expect(userState.state.progress.petCosmetics.has(id)).toBe(true);
    expect(Object.keys(userState.state.progress.animalCosmetics)).toStrictEqual(animalKeys);

    undoLastToggle();

    expect(userState.state.progress.petCosmetics.has(id)).toBe(false);
  });

  it("toggles and undoes a pet skin without creating a bogus animal key", async () => {
    const [[id]] = recordEntries(trackerData.pets.skins);
    const animalKeys = Object.keys(userState.state.progress.animalCosmetics);
    const name = getName("pets/skins", id, "en");

    renderWithFeedback(SearchResults, { locale: "en", query: name });
    await fireEvent.click(screen.getByRole("button", { name: `Check ${name}` }));

    expect(userState.state.progress.petSkins.has(id)).toBe(true);
    expect(Object.keys(userState.state.progress.animalCosmetics)).toStrictEqual(animalKeys);

    undoLastToggle();

    expect(userState.state.progress.petSkins.has(id)).toBe(false);
  });

  it("advances a quest result through the shared quest toast and undoes it", async () => {
    const { id, name } = await checkQuestSearchResult();

    const nextState = userState.state.progress.questStates[id];

    expect(nextState).toBeDefined();

    expectSharedQuestToast(name, nextState);

    const undo = showQuestToast.mock.calls[0]?.[2].onUndo;
    undo();

    expect(questState(id)).toBe("none");
  });
});

/** A quest whose name finds its own search row. */
const questFixture = (): { id: QuestId; name: string } => {
  for (const byType of Object.values(trackerData.quests)) {
    for (const id of Object.keys(byType) as QuestId[]) {
      const name = getName("quests", id, "en");
      const results = searchAllCategories(name, {
        completed: userState.state.progress,
        locale: "en",
        progressionState: userState.progressionState,
        worldState: userState.state.worldState,
      });
      if (results.some((result) => result.category === "quests" && result.id === id)) {
        return { id, name };
      }
    }
  }
  throw new Error("Expected tracker data to contain a searchable quest");
};

const museumOnlyFixture = (): { id: ItemId; name: string } => {
  const canonicalIds = new Set(trackerIndex.almanacEntries.map((entry) => entry.itemIds[0]));
  for (const wing of Object.values(trackerData.museum)) {
    for (const set of Object.values(wing.sets)) {
      const otherIds = set.items.filter((id) => !canonicalIds.has(id));
      for (const id of otherIds) {
        const name = getName("items", id, "en");
        const results = searchAllCategories(name, {
          completed: userState.state.progress,
          locale: "en",
          progressionState: userState.progressionState,
          worldState: userState.state.worldState,
        });
        if (results.some((result) => result.category === "museum" && result.id === id)) {
          return { id, name };
        }
      }
    }
  }
  throw new Error("Expected tracker data to contain a searchable museum-only item");
};

/** An item that is both a canonical almanac entry and a museum set member. */
const overlappingFixture = (): { id: ItemId; name: string } => {
  const canonicalIds = new Set(trackerIndex.almanacEntries.map((entry) => entry.itemIds[0]));
  for (const wing of Object.values(trackerData.museum)) {
    for (const set of Object.values(wing.sets)) {
      const canonicalSetIds = set.items.filter((id) => canonicalIds.has(id));
      for (const id of canonicalSetIds) {
        const name = getName("items", id, "en");
        const results = searchAllCategories(name, {
          completed: userState.state.progress,
          locale: "en",
          progressionState: userState.progressionState,
          worldState: userState.state.worldState,
        });
        if (results.some((result) => result.category === "almanac" && result.id === id)) {
          return { id, name };
        }
      }
    }
  }
  throw new Error("Expected tracker data to contain an item in both the almanac and the museum");
};

/** The toggle button in the search row whose category badge reads `category`. */
const rowToggle = (category: string, name: string): HTMLElement =>
  within(resultRow(category, name)).getByRole("button", { name: `Check ${name}` });

/** The search row for `name` whose category badge reads `category`. */
const resultRow = (category: string, name: string): HTMLElement => {
  const toggleName = `Check ${name}`;
  for (const badge of screen.getAllByText(category, {
    selector: ".search-result__category-name",
  })) {
    const row = badge.closest<HTMLElement>(".search-result");
    if (row && within(row).queryByRole("button", { name: toggleName })) {
      return row;
    }
  }
  throw new Error(`Expected a ${category} search row with a "${toggleName}" toggle`);
};

const undoLastToggle = (): void => {
  expect(showUndoToast).toHaveBeenCalledTimes(1);

  const undo = showUndoToast.mock.calls[0]?.[2];

  expect(undo).toBeTypeOf("function");

  undo();
};
