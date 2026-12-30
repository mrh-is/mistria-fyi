import { fireEvent, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";

import QuestsContent from "#lib/components/quests-content.svelte";
import { showQuestToast } from "#lib/effects/undo-toast.js";
import { userState } from "#lib/stores/user-state.svelte.js";
import { renderWithFeedback } from "#lib/test-utils/render-with-feedback.js";
import { requireFixture } from "#lib/test-utils/require-fixture.js";
import type { QuestId, RecipeId } from "#lib/types/tracker-data.js";

const questState = (id: QuestId) => userState.state.progress.questStates[id] ?? "none";

const questId = "bell_berry_bakewell_tart_challenge" as QuestId;
const recipeId = "kitchen_herb_planter" as RecipeId;
const name = "Bell Berry Bakewell Tart Challenge";

vi.mock(import("#lib/effects/celebrate.js"), () => ({
  celebrate: vi.fn<() => void>(),
  celebrateCategory: vi.fn<() => void>(),
}));
vi.mock(import("#lib/effects/undo-toast.js"), () => ({
  showQuestToast: vi.fn<typeof showQuestToast>(),
}));
vi.mock(import("#lib/presentation/quest-sections.js"), () => ({
  buildQuestSections: () => [
    {
      questType: "story",
      rows: [
        {
          displayName: name,
          id: questId,
          kind: "quest",
          sources: [],
          visibility: { type: "hasUpperFloor" },
        },
      ],
    },
  ],
}));

const openSpoileredStoryQuest = async () => {
  await userState.startTrackingByHand();
  renderWithFeedback(QuestsContent, { locale: "en" });
  await fireEvent.click(await screen.findByRole("button", { name: /^Story Quests,/iu }));
  const toggle = await screen.findByRole("button", { name: "Check spoilered item" });
  return toggle;
};

const confirmSpoileredQuestCheckOff = async (toggle: HTMLElement) => {
  expect(userState.state.progress.almanacRecipes.has(recipeId)).toBe(false);

  await fireEvent.click(toggle);

  expect(questState(questId)).toBe("none");
  expect(showQuestToast).not.toHaveBeenCalled();

  await fireEvent.click(await screen.findByRole("button", { name: "YOLO (just this one thing)" }));

  expect(userState.state.progress.questStates[questId]).toBe("obtained");
};

const completeQuestAndCheckReward = async () => {
  await fireEvent.click(await screen.findByRole("button", { name: "Check spoilered item" }));

  expect(userState.state.progress.questStates[questId]).toBe("completed");
  expect(userState.state.progress.almanacRecipes.has(recipeId)).toBe(true);

  const undoMatcher: unknown = expect.any(Function);

  expect(showQuestToast).toHaveBeenLastCalledWith(name, "completed", {
    locale: "en",
    newlyAdded: [recipeId],
    onUndo: undoMatcher,
  });
};

const undoQuestCompletion = () => {
  const undo = vi.mocked(showQuestToast).mock.lastCall?.[2].onUndo;
  const requiredUndo = requireFixture(undo, "Expected the completion toast’s undo callback");
  requiredUndo();
};

describe("<QuestsContent> check-offs", () => {
  afterEach(() => {
    userState.resetAll();
    vi.clearAllMocks();
  });

  it("confirms a spoilered quest and undoes its completion and recipe reward", async () => {
    const toggle = await openSpoileredStoryQuest();
    await confirmSpoileredQuestCheckOff(toggle);
    await completeQuestAndCheckReward();
    undoQuestCompletion();

    expect(userState.state.progress.questStates[questId]).toBe("obtained");
    expect(userState.state.progress.almanacRecipes.has(recipeId)).toBe(false);
  });
});
