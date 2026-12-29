import { fireEvent, screen, within } from "@testing-library/svelte";
import { beforeEach, describe, expect, it } from "vitest";

import MountAppearancesSection from "#lib/components/mount-appearances-section.svelte";
import { trackerData } from "#lib/data/index.js";
import { getName } from "#lib/data/names.js";
import { userState } from "#lib/stores/user-state.svelte.js";
import { renderWithFeedback } from "#lib/test-utils/render-with-feedback.js";
import type { PerkId } from "#lib/types/tracker-data.js";
import { recordKeys } from "#lib/utils/record.js";

// No test finishes the section, so none fires the confetti that happy-dom can't draw.
const horsepower = "horsepower" as PerkId;

const openMountSection = async (): Promise<void> => {
  renderWithFeedback(MountAppearancesSection, {
    locale: "en",
  });
  const mountName = new RegExp(`^${RegExp.escape(getName("ui", "mount", "en"))},`, "u");
  await fireEvent.click(await screen.findByRole("button", { name: mountName }));
};

const expectAppearanceSubsection = async () => {
  for (const name of ["Appearances", "Perks"]) {
    const heading = screen.getByRole("heading", { level: 3, name });

    expect(
      within(heading).getByRole("button", { name: `${name}, 0 of 3 completed` }),
    ).toHaveAttribute("aria-expanded", "false");
  }
  await fireEvent.click(screen.getByRole("button", { name: "Appearances, 0 of 3 completed" }));
  for (const id of recordKeys(trackerData.mount.appearances)) {
    expect(
      screen.getByRole("button", { name: `Check ${getName("mount", id, "en")}` }),
    ).not.toBeNull();
  }

  expect(screen.queryByRole("button", { name: "Check Horsepower" })).toBeNull();
};

const expectPerkSubsection = async () => {
  await fireEvent.click(screen.getByRole("button", { name: "Perks, 0 of 3 completed" }));
  for (const id of recordKeys(trackerData.mount.perks)) {
    expect(
      screen.getByRole("button", { name: `Check ${getName("perks", id, "en")}` }),
    ).not.toBeNull();
  }
};

const checkHorsepowerPerk = async () => {
  await openMountSection();
  await fireEvent.click(screen.getByRole("button", { name: "Perks, 0 of 3 completed" }));
  const name = getName("perks", horsepower, "en");

  await fireEvent.click(screen.getByRole("button", { name: `Check ${name}` }));
  return name;
};

const expectHorsepowerCompleted = () => {
  expect(userState.state.progress.unlockedPerks.has(horsepower)).toBe(true);
  expect(screen.getByRole("button", { name: "Perks, 1 of 3 completed" })).not.toBeNull();
  expect(screen.getByRole("button", { name: "Mount, 1 of 6 completed" })).not.toBeNull();
};

describe("<MountAppearancesSection>", () => {
  beforeEach(async () => {
    await userState.startTrackingByHand();
    userState.toggleShowSpoilers();
  });

  it("groups appearances & perks in separate subsections, counted in the Mount total", async () => {
    await openMountSection();
    const total =
      recordKeys(trackerData.mount.appearances).length + recordKeys(trackerData.mount.perks).length;

    expect(
      screen.getByRole("button", {
        name: `${getName("ui", "mount", "en")}, 0 of ${total} completed`,
      }),
    ).toHaveAttribute("aria-expanded", "true");

    await expectAppearanceSubsection();
    await expectPerkSubsection();
  });

  it("checks a perk into unlockedPerks, then unchecks it", async () => {
    const name = await checkHorsepowerPerk();
    expectHorsepowerCompleted();

    await fireEvent.click(screen.getByRole("button", { expanded: false, name: "Completed" }));
    await fireEvent.click(await screen.findByRole("button", { name: `Uncheck ${name}` }));

    expect(userState.state.progress.unlockedPerks.has(horsepower)).toBe(false);
    expect(screen.getByRole("button", { name: "Perks, 0 of 3 completed" })).not.toBeNull();
    expect(screen.getByRole("button", { name: "Mount, 0 of 6 completed" })).not.toBeNull();
  });

  it("keeps a finished subsection beside an unfinished one", async () => {
    for (const id of recordKeys(trackerData.mount.appearances)) {
      userState.toggleMountAppearance(id);
    }
    await openMountSection();

    expect(screen.getByRole("button", { name: "Perks, 0 of 3 completed" })).not.toBeNull();
    expect(screen.getByRole("button", { name: "Mount, 3 of 6 completed" })).not.toBeNull();
    expect(screen.getByRole("button", { name: "Appearances, 3 of 3 completed" })).not.toBeNull();
  });
});
