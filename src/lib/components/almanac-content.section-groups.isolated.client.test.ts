import { fireEvent, screen, within } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import AlmanacContent from "#lib/components/almanac-content.svelte";
import { getAlmanacEntryNames, getName } from "#lib/data/names.js";
import { projectAlmanac } from "#lib/engine/projections/almanac.js";
import { toolbarState } from "#lib/stores/toolbar-state.svelte.js";
import { userState } from "#lib/stores/user-state.svelte.js";
import { renderWithFeedback } from "#lib/test-utils/render-with-feedback.js";
// Finishing a section fires confetti, which needs a canvas happy-dom doesn't provide.
import { requireFixture } from "#lib/test-utils/require-fixture.js";
import { ROW_LEAVE_MS } from "#lib/utils/row-timing.js";

vi.mock(import("#lib/effects/celebrate.js"), () => ({
  celebrate: vi.fn<() => void>(),
  celebrateCategory: vi.fn<() => void>(),
}));

const hasSeveralObtainableRows = ({
  rows,
}: ReturnType<typeof projectAlmanac>["sections"][number]) =>
  rows.length >= 2 && rows.every(({ obtainable }) => obtainable);

const leaveOneRow = () => {
  userState.toggleShowSpoilers();
  const candidate = projectAlmanac(userState.progressContext, {
    progressionState: userState.progressionState,
  })
    .sections.filter(hasSeveralObtainableRows)
    .filter(({ rows }) => rows.some(({ doable }) => doable))
    .toSorted((left, right) => left.rows.length - right.rows.length)
    .at(0);
  const section = requireFixture(candidate, "Expected an Almanac section with several entries");
  const doableRow = section.rows.find(({ doable }) => doable);
  const lastRow = requireFixture(doableRow, "Expected the section to have rows");
  for (const { canonicalId } of section.rows) {
    if (canonicalId !== lastRow.canonicalId) {
      userState.toggleAlmanacItem(canonicalId);
    }
  }
  return { lastRow, section };
};

const openSectionWithOneRowLeft = async () => {
  const { section, lastRow } = leaveOneRow();
  const sectionName = new RegExp(`^${RegExp.escape(getName("ui", section.id, "en"))},`, "u");
  const [lastRowName] = getAlmanacEntryNames(lastRow.entry, "en");

  renderWithFeedback(AlmanacContent, { locale: "en" });
  await fireEvent.click(await screen.findByRole("button", { name: sectionName }));
  const toggle = await screen.findByRole("button", { name: `Check ${lastRowName}` });
  return { sectionName, toggle };
};

const expectExpandedSectionUnderCompleted = async (sectionName: RegExp) => {
  const completedHeading = screen.getByRole("heading", {
    level: 2,
    name: "Completed",
  });
  await fireEvent.click(within(completedHeading).getByRole("button"));
  const sectionTrigger = screen.getByRole("button", { name: sectionName });

  expect(
    completedHeading.compareDocumentPosition(sectionTrigger) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).not.toBe(0);
  expect(sectionTrigger).toHaveAttribute("aria-expanded", "true");
};

describe("<AlmanacContent> section groups", () => {
  beforeEach(async () => {
    userState.resetAll();
    await userState.startTrackingByHand();
    toolbarState.closeSearch();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("moves a section finished by a row toggle under Completed once the row has left", async () => {
    const { sectionName, toggle } = await openSectionWithOneRowLeft();

    vi.useFakeTimers();
    await fireEvent.click(toggle);
    await vi.advanceTimersByTimeAsync(ROW_LEAVE_MS - 10);

    expect(screen.queryByRole("heading", { level: 2, name: "Completed" })).toBeNull();

    await vi.advanceTimersByTimeAsync(10);
    await expectExpandedSectionUnderCompleted(sectionName);
  });
});
