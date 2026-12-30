import { fireEvent, render, screen, waitFor, within } from "@testing-library/svelte";
import { flushSync, tick } from "svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";

import FilterPanel from "#lib/components/filter-panel.svelte";
import { SOURCE_FILTERS } from "#lib/data/source-filters.js";
import type { SourceFilter, SourceFilterId } from "#lib/data/source-filters.js";
import { toolbarState } from "#lib/stores/toolbar-state.svelte.js";
import { pageStub } from "#lib/test-utils/page-stub.svelte.js";

const sourceFilter = (id: SourceFilterId): SourceFilter => {
  const filter = SOURCE_FILTERS.find((candidate) => candidate.id === id);
  if (!filter) {
    throw new Error(`Missing source filter: ${id}`);
  }
  return filter;
};

const gatheringFilter = sourceFilter("gathering");
const storesFilter = sourceFilter("stores");

const emulatePhone = (): void => {
  vi.spyOn(globalThis, "matchMedia").mockImplementation(
    (query: string) =>
      ({
        addEventListener: vi.fn<() => void>(),
        dispatchEvent: vi.fn<() => void>(),
        matches: true,
        media: query,
        onchange: null,
        removeEventListener: vi.fn<() => void>(),
      }) as unknown as MediaQueryList,
  );
};

const unobtainable = (): HTMLElement | null =>
  screen.queryByRole("switch", { name: "Unobtainable" });

/** Renders the panel offering the source filters, in the order given. */
const renderSources = (...filters: SourceFilter[]): void => {
  toolbarState.registerSourceFilters("test", filters);
  render(FilterPanel);
};

const sourceSwitches = (gathering: string, stores: string) => ({
  gathering: screen.getByRole("switch", { name: gathering }),
  stores: screen.getByRole("switch", { name: stores }),
});

const sourceTypesButton = (): HTMLElement => screen.getByRole("button", { name: /^Source types/u });

/** The body the button folds away. */
const foldedBy = (button: HTMLElement): Element | null =>
  document.querySelector(`#${button.getAttribute("aria-controls")}`);

const collapsedText = (element: HTMLElement): string =>
  element.textContent.replaceAll(/\s+/gu, " ").trim();

describe("filterPanel interactions", () => {
  it("offers the unobtainable filter only while the almanac is mounted", async () => {
    render(FilterPanel);

    expect(unobtainable()).toBeNull();

    toolbarState.registerSourceFilters("almanac", []);
    await tick();

    expect(unobtainable()).toBeInTheDocument();

    toolbarState.unregisterSourceFilters("almanac");
    await tick();

    expect(unobtainable()).toBeNull();
  });

  it("toggles the unobtainable filter", async () => {
    toolbarState.registerSourceFilters("almanac", []);
    render(FilterPanel);
    const toggle = screen.getByRole("switch", { name: "Unobtainable" });
    await fireEvent.click(toggle);

    expect(toolbarState.showUnobtainable).toBe(true);

    await fireEvent.click(toggle);

    expect(toolbarState.showUnobtainable).toBe(false);
  });

  it("starts with every source group on", () => {
    renderSources(gatheringFilter, storesFilter);
    const { gathering, stores } = sourceSwitches("Gathering", "Stores");

    expect(gathering).toBeChecked();
    expect(stores).toBeChecked();
    expect(toolbarState.isSourceFilterNarrowing).toBe(false);
  });

  it("toggles source groups and reflects the pressed state", async () => {
    renderSources(gatheringFilter, storesFilter);
    const { gathering, stores } = sourceSwitches("Gathering", "Stores");
    await fireEvent.click(gathering);

    expect(gathering).not.toBeChecked();
    expect(stores).toBeChecked();
    expect(toolbarState.isSourceFilterNarrowing).toBe(true);

    await fireEvent.click(gathering);

    expect(gathering).toBeChecked();
    expect(toolbarState.isSourceFilterNarrowing).toBe(false);
  });

  it("labels source groups in the page locale and keys their state on IDs", async () => {
    pageStub.data = { ...pageStub.data, locale: "ja" };
    renderSources(gatheringFilter, storesFilter);
    const { gathering, stores } = sourceSwitches("採集", "ショップ");
    await fireEvent.click(gathering);

    expect(gathering).not.toBeChecked();
    expect(stores).toBeChecked();
    expect([...toolbarState.enabledSourceFilterIds]).toStrictEqual(["stores"]);

    await fireEvent.click(gathering);

    expect(toolbarState.enabledSourceFilterIds.has("gathering")).toBe(true);
  });

  it("opens and dismisses the source-types explainer", async () => {
    toolbarState.registerSourceFilters("test", [gatheringFilter]);
    render(FilterPanel);

    await fireEvent.click(screen.getByRole("button", { name: "About source types" }));

    const dialog = await screen.findByRole("dialog", { name: "Source types" });

    expect(within(dialog).getByText("Gathering")).toBeInTheDocument();
    expect(
      within(dialog).getByText("Foraging, Bug catching, Artifact digs, and Equipment"),
    ).toBeInTheDocument();

    await fireEvent.click(within(dialog).getByRole("button", { name: "Got it" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });

  it("keeps every section expanded without a disclosure control on wide screens", () => {
    renderSources(gatheringFilter, storesFilter);

    expect(screen.getByRole("heading", { name: "Source types" })).toBeInTheDocument();
    expect(document.querySelector("[aria-expanded]")).toBeNull();
    expect(screen.getByRole("switch", { name: "Gathering" })).toBeVisible();
  });

  it("offers no Completed switch or availability windows", () => {
    toolbarState.registerSourceFilters("almanac", []);
    render(FilterPanel);

    expect(screen.queryByRole("switch", { name: "Completed" })).toBeNull();
    expect(screen.queryByText("When to find")).toBeNull();
  });
});

describe("filterPanel on phones", () => {
  beforeEach(() => {
    emulatePhone();
  });

  it("collapses source types into a summarized disclosure", () => {
    renderSources(gatheringFilter, storesFilter);
    const sourceTypes = sourceTypesButton();

    expect(sourceTypes).toHaveAttribute("aria-expanded", "false");
    expect(sourceTypes).toHaveTextContent("Source types All types");
    // A collapsed body is inert at once & hidden by CSS once its closing transition ends.
    expect(foldedBy(sourceTypes)).toHaveAttribute("inert");
    expect(screen.queryByRole("button", { name: "About source types" })).toBeNull();
  });

  it("expands source types, fading the summary out", async () => {
    renderSources(gatheringFilter, storesFilter);
    const sourceTypes = sourceTypesButton();
    await fireEvent.click(sourceTypes);

    expect(sourceTypes).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: "About source types" })).toBeVisible();
    // The summary stays mounted to fade out; CSS hides it, & drops it from the name, once faded.
    expect(sourceTypes.querySelector(".disclosure__summary")).toHaveClass(
      "disclosure__summary--hidden",
    );
    expect(foldedBy(sourceTypes)).not.toHaveAttribute("inert");
  });

  it("summarizes what's left on when source types collapse again", async () => {
    renderSources(gatheringFilter, storesFilter);
    const sourceTypes = sourceTypesButton();
    await fireEvent.click(sourceTypes);
    await fireEvent.click(screen.getByRole("switch", { name: "Gathering" }));
    await fireEvent.click(sourceTypes);

    expect(sourceTypes).toHaveAttribute("aria-expanded", "false");
    expect(sourceTypes).toHaveTextContent("Source types Only stores");
    expect(sourceTypes.querySelector(".disclosure__summary")).not.toHaveClass(
      "disclosure__summary--hidden",
    );
    expect(foldedBy(sourceTypes)).toHaveAttribute("inert");
  });

  it("lists up to three enabled source types, then counts them", () => {
    const ids: SourceFilterId[] = ["chests", "fishing", "gathering", "museum", "stores"];
    const filters = ids.map((id) => sourceFilter(id));
    renderSources(...filters);
    const sourceTypes = sourceTypesButton();
    const summaries = filters.map((filter) => {
      toolbarState.toggleSourceFilter(filter);
      flushSync();
      return collapsedText(sourceTypes);
    });

    expect(summaries).toStrictEqual([
      "Source types 4 of 5",
      "Source types Gathering, museum, & stores",
      "Source types Museum & stores",
      "Source types Only stores",
      "Source types No types",
    ]);
  });

  it("names what the show toggle leaves in view", async () => {
    toolbarState.registerSourceFilters("almanac", []);
    render(FilterPanel);
    const show = screen.getByRole("button", { name: /^Show/u });

    expect(show).toHaveAttribute("aria-expanded", "false");
    expect(show).toHaveTextContent("Show Obtainable");
    expect(document.querySelector("#show-filter-body")).toHaveAttribute("inert");

    toolbarState.showUnobtainable = true;
    await tick();

    expect(show).toHaveTextContent("Show Everything");
  });

  it("expands the show section with its switch in the saved state", async () => {
    toolbarState.registerSourceFilters("almanac", []);
    toolbarState.showUnobtainable = true;
    render(FilterPanel);
    const show = screen.getByRole("button", { name: /^Show/u });
    await fireEvent.click(show);

    expect(show).toHaveAttribute("aria-expanded", "true");
    expect(unobtainable()).toBeChecked();
  });

  it("remembers expanded sections for the session across panel openings", async () => {
    toolbarState.registerSourceFilters("test", [gatheringFilter]);
    const first = render(FilterPanel);
    await fireEvent.click(screen.getByRole("button", { name: /^Source types/u }));
    first.unmount();

    render(FilterPanel);

    expect(screen.getByRole("button", { name: /^Source types/u })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(screen.getByRole("switch", { name: "Gathering" })).toBeVisible();
  });
});
