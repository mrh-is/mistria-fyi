import { fireEvent, waitFor } from "@testing-library/svelte";
import { tick } from "svelte";
import { beforeEach, describe, expect, it } from "vitest";

import AlmanacContent from "#lib/components/almanac-content.svelte";
import { INITIAL_ROW_BUDGET } from "#lib/controllers/row-reveal.svelte.js";
import { trackerData } from "#lib/data/index.js";
import { getName } from "#lib/data/names.js";
import { toolbarState } from "#lib/stores/toolbar-state.svelte.js";
import { userState } from "#lib/stores/user-state.svelte.js";
import { renderWithFeedback } from "#lib/test-utils/render-with-feedback.js";
import { requireFixture } from "#lib/test-utils/require-fixture.js";
import type { ItemId, QuestId } from "#lib/types/tracker-data.js";
import { recordEntries } from "#lib/utils/record.js";

const sectionTotalLabel = (trigger: HTMLElement) =>
  /of (?<total>[\d,]+) completed/u.exec(trigger.getAttribute("aria-label") ?? "")?.[1];

const expectCrystalHiddenAfterMarketUpgrade = async (
  section: { name: RegExp },
  view: ReturnType<typeof renderWithFeedback>,
) => {
  toolbarState.setSearchQuery("Song Crystal");
  userState.setQuestState("upgrade_the_saturday_market_plaza" as QuestId, "completed");
  await tick();

  expect(view.queryByRole("button", section)).toBeNull();
};

const expectCrystalVisibilityAfterQuestReset = async (
  section: { name: RegExp },
  questId: QuestId,
  view: ReturnType<typeof renderWithFeedback>,
) => {
  userState.setQuestState(questId, "none");
  await tick();

  expect(view.queryByRole("button", section)).toBeNull();

  userState.toggleShowSpoilers();

  await expect(view.findByRole("button", section)).resolves.toBeInTheDocument();
};

const findLongAlmanacCategory = () => {
  // The smallest section that still needs several frames, to keep the test quick.
  const category = recordEntries(trackerData.almanac)
    .filter(([, { items }]) => items.length > INITIAL_ROW_BUDGET * 3)
    .toSorted(([, left], [, right]) => left.items.length - right.items.length)
    .at(0);
  const requiredCategory = requireFixture(
    category,
    "Expected an Almanac category that needs several frames",
  );
  const [categoryId, { items }] = requiredCategory;
  const categoryName = getName("ui", categoryId, "en");
  return { categoryName, items };
};

const renderLongAlmanacSection = async (categoryName: string) => {
  userState.toggleShowSpoilers();

  const view = renderWithFeedback(AlmanacContent, { locale: "en" });
  await tick();

  const trigger = view.getByRole("button", {
    name: new RegExp(`^${escapeRegExp(categoryName)}, 0 of [\\d,]+ completed$`, "u"),
  });
  const totalLabel = sectionTotalLabel(trigger);
  const total = Number(totalLabel?.replaceAll(",", ""));
  return { total, trigger, view };
};

const openAndWaitForAllSectionRows = async (trigger: HTMLElement, total: number) => {
  await fireEvent.click(trigger);

  const section = trigger.closest("[data-tracker-section]");
  const requiredSection = requireFixture(section, "Expected the trigger inside its section");

  expect(requiredSection.querySelectorAll("[data-tracker-row]").length).toBeGreaterThan(0);

  await Promise.all(
    [...requiredSection.querySelectorAll('[data-shelf-heading] [aria-expanded="false"]')].map(
      (fold) => fireEvent.click(fold),
    ),
  );
  await waitFor(
    () => {
      expect(requiredSection.querySelectorAll("[data-tracker-row]")).toHaveLength(total);
    },
    { timeout: 5000 },
  );
};

describe("<AlmanacContent> section visibility & row reveal", () => {
  beforeEach(async () => {
    await userState.startTrackingByHand();
  });

  it("reveals the Song Crystals section after Meet the New Vendors", async () => {
    const section = { name: /^Song Crystals?,/u };
    const questId = "meet_the_new_vendors" as QuestId;
    const view = renderWithFeedback(AlmanacContent, { locale: "en" });

    expect(view.queryByRole("button", section)).toBeNull();

    await expectCrystalHiddenAfterMarketUpgrade(section, view);

    userState.setQuestState(questId, "completed");

    await expect(view.findByRole("button", section)).resolves.toBeInTheDocument();

    await expectCrystalVisibilityAfterQuestReset(section, questId, view);
  });

  it("shows Date Inspiration without a duplicate Dates checklist", async () => {
    userState.toggleShowSpoilers();
    const view = renderWithFeedback(AlmanacContent, { locale: "en" });
    await tick();

    expect(view.getByRole("button", { name: /^Date Inspiration,/u })).toBeInTheDocument();
    expect(view.queryByRole("button", { name: /^Dates,/u })).toBeNull();
  });

  it("renders every row of a long section without a show-more button", async () => {
    const { categoryName, items } = findLongAlmanacCategory();
    const { total, trigger, view } = await renderLongAlmanacSection(categoryName);

    expect(total).toBeGreaterThan(INITIAL_ROW_BUDGET);
    expect(items.length).toBeGreaterThanOrEqual(total);

    await openAndWaitForAllSectionRows(trigger, total);

    expect(view.queryByRole("button", { name: /^Show \d+ more/u })).toBeNull();
  });
});

describe("<AlmanacContent> localized & variant search", () => {
  beforeEach(async () => {
    await userState.startTrackingByHand();
  });

  it("renders an item name from the Japanese locale chunk", async () => {
    const turnip = "turnip" as ItemId;
    const japaneseName = getName("items", turnip, "ja");

    expect(japaneseName).not.toBe(getName("items", turnip, "en"));

    toolbarState.setSearchQuery(japaneseName);

    const view = renderWithFeedback(AlmanacContent, { locale: "ja" });

    await expect(view.findByText(japaneseName)).resolves.toBeInTheDocument();
  });

  it("filters a merged row by a noncanonical member's name", async () => {
    // Single & double beds share one recipe, so the row is named for the single bed.
    userState.toggleShowSpoilers();
    toolbarState.setSearchQuery("Emerald Double Bed");

    const view = renderWithFeedback(AlmanacContent, { locale: "en" });

    await expect(view.findByText("Emerald Single Bed")).resolves.toBeInTheDocument();
  });

  it("shows a same-named row’s variant under its name, & finds the row by it", async () => {
    userState.toggleShowSpoilers();
    toolbarState.setSearchQuery("oak window");

    const view = renderWithFeedback(AlmanacContent, { locale: "en" });

    // Six rows share each name; the word & the name each match half of the query.
    const subtitles = await view.findAllByText("Oak");

    expect(subtitles.map((subtitle) => subtitle.parentElement?.textContent.trim())).toStrictEqual(
      expect.arrayContaining([
        expect.stringMatching(/^Animated Clouds Window\s*Oak$/u),
        expect.stringMatching(/^Animated Clouds Window Seat\s*Oak$/u),
      ]),
    );

    for (const subtitle of subtitles) {
      expect(subtitle).toHaveClass("tracker-row__subtitle");
    }

    expect(
      view.getByRole("button", { name: "Check Animated Clouds Window, Oak" }),
    ).toBeInTheDocument();
    expect(view.queryByText("Walnut")).toBeNull();
  });

  it("shows no subtitle on a row without a variant", async () => {
    toolbarState.setSearchQuery("Turnip");

    const view = renderWithFeedback(AlmanacContent, { locale: "en" });

    const name = await view.findByText("Turnip");

    expect(name.querySelector(".tracker-row__subtitle")).toBeNull();
    expect(view.getByRole("button", { name: "Check Turnip" })).toBeInTheDocument();
  });
});

const escapeRegExp = (value: string): string =>
  value.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`);
