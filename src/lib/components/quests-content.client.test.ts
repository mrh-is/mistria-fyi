import { fireEvent, waitFor, within } from "@testing-library/svelte";
import { tick } from "svelte";
import { beforeEach, describe, expect, it } from "vitest";

import QuestsContent from "#lib/components/quests-content.svelte";
import { trackerData } from "#lib/data/index.js";
import { extractSaveProgress } from "#lib/engine/import-save.js";
import { toolbarState } from "#lib/stores/toolbar-state.svelte.js";
import { userState } from "#lib/stores/user-state.svelte.js";
import { renderWithFeedback } from "#lib/test-utils/render-with-feedback.js";
import { requireFixture } from "#lib/test-utils/require-fixture.js";
import { recordKeys } from "#lib/utils/record.js";

const renderSummerQuests = async () => {
  userState.setSeason("summer");
  const view = renderWithFeedback(QuestsContent, { locale: "en" });
  await tick();
  return view;
};

const expectSearchShowsOnlyMatchingShelf = async (view: ReturnType<typeof renderWithFeedback>) => {
  toolbarState.setSearchQuery("Berries");
  await tick();

  expect(view.getByRole("heading", { name: "Fetch quests" })).toBeVisible();

  const matches = within(view.getByRole("group", { name: "Not now" }));

  expect(matches.getByRole("heading", { level: 3, name: "Not now" })).toBeVisible();
  expect(matches.getAllByRole("button", { name: "Check Wild Berries" })).toHaveLength(3);
  expect(view.queryByRole("heading", { name: "To do" })).toBeNull();
};

describe("<QuestsContent> shelf headings", () => {
  it("labels the matching shelf without the unfiltered section's shelf heading", async () => {
    const view = await renderSummerQuests();

    expect(view.getByRole("heading", { level: 2, name: "To do" })).toBeVisible();

    await expectSearchShowsOnlyMatchingShelf(view);

    toolbarState.setSearchQuery("");
    await tick();

    expect(view.getByRole("heading", { level: 2, name: "To do" })).toBeVisible();
  });
});

const renderImportedQuestProgress = async () => {
  // Synthetic late-game progress: Crown & Cooking are complete, while Story has quests left.
  const completedQuestIds = [
    ...recordKeys(trackerData.quests.crown),
    ...recordKeys(trackerData.quests.cooking),
    ...recordKeys(trackerData.quests.story)
      .filter((id) => id !== "reach_copper_star_town_rank")
      .slice(0, 48),
  ];
  await userState.mergeFromSave(
    extractSaveProgress({ quests: { completed_quests: completedQuestIds } }).completed,
  );
  userState.setRenown(10);
  const view = renderWithFeedback(QuestsContent, { locale: "en" });
  await tick();
  return view;
};

const expectStoryWithoutCompletedNotes = async (view: ReturnType<typeof renderWithFeedback>) => {
  const storyButton = view.getByRole("button", { name: /^Story Quests,/iu });
  await fireEvent.click(storyButton);
  const story = requireFixture(
    storyButton.closest("section, .section"),
    "Expected the Story section",
  );
  await fireEvent.click(within(story as HTMLElement).getByRole("button", { name: "Not now" }));
  await waitFor(() => {
    expect(story.querySelectorAll("[data-tracker-row]")).toHaveLength(9);
  });

  expect(story.querySelector("[data-tracker-empty]")).toBeNull();
};

const expectCompletedCrownWithoutEmptyNotes = async (
  view: ReturnType<typeof renderWithFeedback>,
) => {
  const pageFold = view.getByRole("heading", { level: 2, name: "Completed" });
  await fireEvent.click(within(pageFold).getByRole("button"));
  const crownButton = view.getByRole("button", { name: /^Crown Requests,/iu });
  await fireEvent.click(crownButton);
  const crown = requireFixture(crownButton.closest(".section"), "Expected the Crown section");
  await tick();
  // The Story section above takes the rows rendered at once; Crown's arrive over frames.
  await waitFor(() => {
    expect(crown.querySelectorAll("[data-tracker-row]")).toHaveLength(
      recordKeys(trackerData.quests.crown).length,
    );
  });

  expect(crown.querySelector("[data-tracker-empty]")).toBeNull();
};

describe("<QuestsContent> empty sections", () => {
  beforeEach(async () => {
    await userState.startTrackingByHand();
    userState.toggleShowSpoilers();
  });

  // The `client` project shares stores across the files a worker runs, so leave spoilers off &
  // the toolbar closed for the next file.

  it("keeps completed sections' notes out from under incomplete sections after an import", async () => {
    const view = await renderImportedQuestProgress();

    expect(view.container.querySelector("[data-tracker-empty]")).toBeNull();

    await expectStoryWithoutCompletedNotes(view);
    await expectCompletedCrownWithoutEmptyNotes(view);
  });

  it("takes a section off the page while filters hide all its sources", async () => {
    const view = renderWithFeedback(QuestsContent, { locale: "en" });
    await tick();

    expect(
      view.getByRole("button", { name: (name) => name.startsWith("Fetch quests") }),
    ).toBeInTheDocument();

    toolbarState.hideAllSourceFilters();
    await tick();

    expect(
      view.queryByRole("button", { name: (name) => name.startsWith("Fetch quests") }),
    ).toBeNull();

    toolbarState.resetSourceFilters();
    await tick();

    expect(
      view.getByRole("button", { name: (name) => name.startsWith("Fetch quests") }),
    ).toBeInTheDocument();
  });
});
