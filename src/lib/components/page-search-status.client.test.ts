import { fireEvent } from "@testing-library/svelte";
import { tick } from "svelte";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import MuseumContent from "#lib/components/museum-content.svelte";
import PageSearchStatus from "#lib/components/page-search-status.svelte";
import SearchGuideLink from "#lib/components/search-guide-link.svelte";
import { SOURCE_FILTERS } from "#lib/data/source-filters.js";
import type { FilteredCounts } from "#lib/engine/shelves.js";
import { toolbarState } from "#lib/stores/toolbar-state.svelte.js";
import { userState } from "#lib/stores/user-state.svelte.js";
import { renderWithFeedback } from "#lib/test-utils/render-with-feedback.js";

const KEY = Symbol("test");

const report = (visible: number, filtered: Partial<FilteredCounts> = {}): void => {
  toolbarState.registerPageSearch(KEY, () => ({
    filtered: { completed: 0, notNow: 0, todo: 0, ...filtered },
    visible,
  }));
};

const NOTE = "[data-page-search-status]";

const narrowSources = (): void => {
  toolbarState.registerSourceFilters("test", [SOURCE_FILTERS[0], SOURCE_FILTERS[1]]);
  toolbarState.toggleSourceFilter(SOURCE_FILTERS[0]);
};

/** A page whose filters hide everything, with a ledger on it. */
const renderEmptyPage = async () => {
  report(0);
  narrowSources();
  const page = renderWithFeedback(PageSearchStatus);
  const ledger = renderWithFeedback(PageSearchStatus, { placement: "ledger" });
  await tick();
  return { ledger, page };
};

const search = async (query: string) => {
  toolbarState.openSearch();
  toolbarState.setSearchQuery(query);
  const view = renderWithFeedback(PageSearchStatus);
  await tick();
  return view;
};

describe("<PageSearchStatus> search & filter status", () => {
  beforeEach(async () => {
    await userState.startTrackingByHand();
  });

  // Client test files share this store, so a filter left on would hide rows on their pages.
  afterEach(() => {
    toolbarState.unregisterSourceFilters("test");
  });

  it("stays quiet without a search", () => {
    const view = renderWithFeedback(PageSearchStatus);

    expect(view.getByRole("status")).toHaveTextContent("");
    expect(view.container.querySelector(NOTE)).toBeNull();
  });

  it("says when nothing matches at all", async () => {
    report(0);
    const view = await search("zzz");

    expect(view.getAllByText("No items found")).not.toHaveLength(0);
    expect(view.getByRole("status")).toHaveTextContent("No items found");
  });

  it("blames the filters, quietly, when they hide every match", async () => {
    report(0, { todo: 1 });
    const view = await search("bass");

    expect(view.getByRole("status")).toHaveTextContent("1 To do item is being filtered out.");
    expect(view.getAllByText("Your filters leave nothing on this page.")).not.toHaveLength(0);
    expect(view.queryByRole("button", { name: "Show anyway" })).toBeNull();
  });

  it("gives one note, for the most actionable shelf", async () => {
    report(1, { completed: 4, notNow: 2 });
    const view = await search("bass");

    expect(view.getByRole("status")).toHaveTextContent(
      "1 result. 2 Not now items are being filtered out.",
    );
  });

  // The reader set the filters, & the filter button shows they're on, so only a screen reader hears it.
  it("announces what filters take away without showing a notice", async () => {
    report(3, { todo: 2 });
    narrowSources();
    const view = renderWithFeedback(PageSearchStatus);
    await tick();

    expect(view.getByRole("status")).toHaveTextContent("2 To do items are being filtered out.");
    expect(view.container.querySelector(NOTE)).toBeNull();
  });
});

describe("<PageSearchStatus> empty pages & changed queries", () => {
  beforeEach(async () => {
    await userState.startTrackingByHand();
  });

  afterEach(() => {
    toolbarState.unregisterSourceFilters("test");
  });

  it("says so when filters leave nothing on the page", async () => {
    report(0);
    narrowSources();
    const view = renderWithFeedback(PageSearchStatus);
    await tick();

    expect(view.getByRole("status")).toHaveTextContent("Your filters leave nothing on this page.");
  });

  it("moves the empty note into the ledger", async () => {
    const { ledger, page } = await renderEmptyPage();

    // One visible note, in the ledger, & one live region, on the page.
    expect(page.container.querySelector(NOTE)).toBeNull();
    expect(ledger.container.querySelector(NOTE)).not.toBeNull();
    expect(ledger.container.querySelector("[role=status]")).toBeNull();
    expect(page.getByRole("status")).toHaveTextContent("Your filters leave nothing on this page.");
  });

  it("offers to clear the filters from the ledger's note", async () => {
    const { ledger } = await renderEmptyPage();
    await fireEvent.click(ledger.getByRole("button", { name: "Clear filters" }));

    expect(toolbarState.isSourceFilterNarrowing).toBe(false);
  });

  it("shows the note on the page again once its ledger goes", async () => {
    const { ledger, page } = await renderEmptyPage();
    ledger.unmount();
    await tick();

    expect(page.container.querySelector(NOTE)).not.toBeNull();
  });

  it("announces a changed query", async () => {
    report(2);
    const view = await search("bass");

    expect(view.getByRole("status")).toHaveTextContent("2 results");

    report(1);
    toolbarState.setSearchQuery("sea bass");
    await tick();

    expect(view.getByRole("status")).toHaveTextContent("1 result");
  });
});

describe("<PageSearchStatus> filter pause", () => {
  beforeEach(async () => {
    await userState.startTrackingByHand();
  });

  it("ends the pause with the search", () => {
    toolbarState.setSearchQuery("bass");
    toolbarState.searchShowsAll = true;

    toolbarState.setSearchQuery("");

    expect(toolbarState.searchShowsAll).toBe(false);
  });

  it("ends the pause when only spaces are left", () => {
    toolbarState.setSearchQuery("bass");
    toolbarState.searchShowsAll = true;

    toolbarState.setSearchQuery("   ");

    expect(toolbarState.searchQuery).toBe("");
    expect(toolbarState.searchShowsAll).toBe(false);
  });
});

describe("<PageSearchStatus> whole-guide search", () => {
  beforeEach(async () => {
    await userState.startTrackingByHand();
  });

  it("offers the whole guide below the page, as a link that keeps the query", async () => {
    toolbarState.setSearchQuery("zzz");
    const view = renderWithFeedback(SearchGuideLink, { locale: "en" });
    await tick();

    const link = view.getByRole("link", { name: "Search the entire Field Guide for “zzz”" });

    expect(view.getByText("Don’t see what you’re looking for?")).toBeInTheDocument();

    link.addEventListener("click", (event) => {
      event.preventDefault();
    });
    await fireEvent.click(link);
    toolbarState.finishSearchAfterNavigation();

    expect(toolbarState.searchQuery).toBe("zzz");
  });

  it("offers nothing without a search", () => {
    const view = renderWithFeedback(SearchGuideLink, { locale: "en" });

    expect(view.queryByRole("link")).toBeNull();
  });

  it("carries the search through one navigation only", () => {
    toolbarState.openSearch();
    toolbarState.setSearchQuery("bass");

    toolbarState.carrySearchToNextPage();
    toolbarState.finishSearchAfterNavigation();

    expect(toolbarState.searchQuery).toBe("bass");

    toolbarState.finishSearchAfterNavigation();

    expect(toolbarState.searchQuery).toBe("");
  });

  it("finds a winter fish in spring, because availability never hides a row", async () => {
    toolbarState.openSearch();
    toolbarState.setSearchQuery("catfish");
    const museum = renderWithFeedback(MuseumContent, { locale: "en" });
    await tick();
    await tick();

    await expect(museum.findByText("Flathead Catfish")).resolves.toBeInTheDocument();
  });
});
