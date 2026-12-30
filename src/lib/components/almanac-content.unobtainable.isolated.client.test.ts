import { fireEvent, waitFor } from "@testing-library/svelte";
import { tick } from "svelte";
import { afterEach, describe, expect, it, vi } from "vitest";

import AlmanacContent from "#lib/components/almanac-content.svelte";
import FilterPanel from "#lib/components/filter-panel.svelte";
import { toolbarState } from "#lib/stores/toolbar-state.svelte.js";
import { userState } from "#lib/stores/user-state.svelte.js";
import { renderWithFeedback } from "#lib/test-utils/render-with-feedback.js";
import type { ItemId, VillagerId } from "#lib/types/tracker-data.js";

// The current game data gives marriage items alternate sources. Use an exclusive source
// fixture so applicability is exercised even when no shipped entry is currently unobtainable.
vi.mock(import("#lib/data/index.js"), async (importOriginal) => {
  const original = await importOriginal();
  const { buildTrackerIndex } = await import("#lib/data/tracker-index.js");
  const { mutableCopy } = await import("#lib/utils/mutable.js");
  const fixtureData = mutableCopy(original.trackerData);
  fixtureData.items["turnip" as ItemId].sources = [
    { type: "proposal", villagerId: "adeline" as VillagerId },
  ];
  return { trackerData: fixtureData, trackerIndex: buildTrackerIndex(fixtureData) };
});

const renderTurnipSearchWithFilter = async () => {
  userState.resetAll();
  userState.setVillagerRelationship("adeline" as VillagerId, "platonic");
  toolbarState.setSearchQuery("Turnip");
  const view = renderWithFeedback(AlmanacContent, { locale: "en" });
  await tick();
  const filters = renderWithFeedback(FilterPanel, {});
  const toggle = filters.getByRole("switch", { name: "Unobtainable" });
  return { toggle, view };
};

describe("<AlmanacContent> unobtainable rows", () => {
  afterEach(() => {
    toolbarState.showUnobtainable = false;
    toolbarState.closeSearch();
    userState.resetAll();
  });

  it("reveals an unobtainable row with the filter and hides it again", async () => {
    const { toggle, view } = await renderTurnipSearchWithFilter();

    expect(toggle).not.toBeChecked();
    expect(view.queryByText("Turnip", { exact: true })).toBeNull();

    await fireEvent.click(toggle);

    expect(toggle).toBeChecked();
    await expect(view.findByText("Turnip", { exact: true })).resolves.toBeInTheDocument();

    await fireEvent.click(toggle);
    await waitFor(() => {
      expect(view.queryByText("Turnip", { exact: true })).toBeNull();
    });
  });
});
