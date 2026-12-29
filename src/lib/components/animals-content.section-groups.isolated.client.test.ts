import { fireEvent, screen, within } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import AnimalsContent from "#lib/components/animals-content.svelte";
import { trackerData } from "#lib/data/index.js";
import { getName, nameCollator } from "#lib/data/names.js";
import { getMaxMineFloor } from "#lib/engine/progress.js";
import { toolbarState } from "#lib/stores/toolbar-state.svelte.js";
import { userState } from "#lib/stores/user-state.svelte.js";
import { renderWithFeedback } from "#lib/test-utils/render-with-feedback.js";
// Finishing a section fires confetti, which needs a canvas happy-dom doesn't provide.
import { requireFixture } from "#lib/test-utils/require-fixture.js";
import { recordKeys } from "#lib/utils/record.js";
import { ROW_LEAVE_MS } from "#lib/utils/row-timing.js";

vi.mock(import("#lib/effects/celebrate.js"), () => ({
  celebrate: vi.fn<() => void>(),
  celebrateCategory: vi.fn<() => void>(),
}));

const leaveOneMountAppearance = () => {
  userState.toggleShowSpoilers();
  userState.setMineFloor(getMaxMineFloor());
  // Finished rows stay listed, so the finished section keeps rendering & can move.
  const appearanceIds = recordKeys(trackerData.mount.appearances).toSorted((left, right) =>
    nameCollator("en").compare(getName("mount", left, "en"), getName("mount", right, "en")),
  );
  const lastId = requireFixture(appearanceIds.at(-1), "Expected mount appearances");
  for (const id of appearanceIds.slice(0, -1)) {
    userState.toggleMountAppearance(id);
  }
  for (const id of recordKeys(trackerData.mount.perks)) {
    userState.togglePerk(id);
  }
  return lastId;
};

const openMountWithOneAppearanceLeft = async (
  lastId: ReturnType<typeof leaveOneMountAppearance>,
) => {
  const mountName = new RegExp(`^${RegExp.escape(getName("ui", "mount", "en"))},`, "u");

  renderWithFeedback(AnimalsContent, { locale: "en" });
  await fireEvent.click(await screen.findByRole("button", { name: mountName }));
  await fireEvent.click(screen.getByRole("button", { name: /^Appearances,/u }));
  const toggle = await screen.findByRole("button", {
    name: `Check ${getName("mount", lastId, "en")}`,
  });
  return { mountName, toggle };
};

const expectOnlyMountUnderCompleted = async (mountName: RegExp) => {
  const completedHeading = screen.getByRole("heading", {
    level: 2,
    name: "Completed",
  });
  await fireEvent.click(within(completedHeading).getByRole("button"));
  const mountTrigger = screen.getByRole("button", { name: mountName });
  const petSkinsTrigger = screen.getByRole("button", { name: /^Pet skins,/u });

  expect(
    petSkinsTrigger.compareDocumentPosition(completedHeading) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).not.toBe(0);
  expect(
    completedHeading.compareDocumentPosition(mountTrigger) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).not.toBe(0);
  expect(mountTrigger).toHaveAttribute("aria-expanded", "true");
};

describe("<AnimalsContent> section groups", () => {
  beforeEach(async () => {
    userState.resetAll();
    await userState.startTrackingByHand();
    toolbarState.closeSearch();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  // The mount section holds its group through the section context rather than the page's toggles.
  it("holds a sub-section finished by a row toggle, then moves it under Completed", async () => {
    const lastId = leaveOneMountAppearance();
    const { mountName, toggle } = await openMountWithOneAppearanceLeft(lastId);

    vi.useFakeTimers();
    await fireEvent.click(toggle);
    await vi.advanceTimersByTimeAsync(ROW_LEAVE_MS - 10);

    expect(screen.queryByRole("heading", { level: 2, name: "Completed" })).toBeNull();

    await vi.advanceTimersByTimeAsync(10);
    await expectOnlyMountUnderCompleted(mountName);
  });
});
