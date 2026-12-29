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
import type { ItemId, QuestId } from "#lib/types/tracker-data.js";
import { recordEntries } from "#lib/utils/record.js";

describe("<AlmanacContent>", () => {
  beforeEach(async () => {
    await userState.startTrackingByHand();
  });

  it("reveals the Song Crystals section after Meet the New Vendors", async () => {
    const section = { name: /^Song Crystals?,/u };
    const questId = "meet_the_new_vendors" as QuestId;
    const view = renderWithFeedback(AlmanacContent, { locale: "en" });

    expect(view.queryByRole("button", section)).toBeNull();

    toolbarState.setSearchQuery("Song Crystal");
    userState.setQuestState("upgrade_the_saturday_market_plaza" as QuestId, "completed");
    await tick();

    expect(view.queryByRole("button", section)).toBeNull();

    userState.setQuestState(questId, "completed");

    await expect(view.findByRole("button", section)).resolves.toBeInTheDocument();

    userState.setQuestState(questId, "none");
    await tick();

    expect(view.queryByRole("button", section)).toBeNull();

    userState.toggleShowSpoilers();

    await expect(view.findByRole("button", section)).resolves.toBeInTheDocument();
  });

  it("shows Date Inspiration without a duplicate Dates checklist", async () => {
    userState.toggleShowSpoilers();
    const view = renderWithFeedback(AlmanacContent, { locale: "en" });
    await tick();

    expect(view.getByRole("button", { name: /^Date Inspiration,/u })).toBeInTheDocument();
    expect(view.queryByRole("button", { name: /^Dates,/u })).toBeNull();
  });

  it("renders every row of a long section without a show-more button", async () => {
    // The smallest section that still needs several frames, to keep the test quick.
    const category = recordEntries(trackerData.almanac)
      .filter(([, { items }]) => items.length > INITIAL_ROW_BUDGET * 3)
      .toSorted(([, left], [, right]) => left.items.length - right.items.length)
      .at(0);
    if (!category) {
      throw new Error("Expected an Almanac category that needs several frames");
    }
    const [categoryId, { items }] = category;
    const categoryName = getName("ui", categoryId, "en");
    userState.toggleShowSpoilers();

    const view = renderWithFeedback(AlmanacContent, { locale: "en" });
    await tick();

    const trigger = view.getByRole("button", {
      name: new RegExp(`^${escapeRegExp(categoryName)}, 0 of [\\d,]+ completed$`, "u"),
    });
    const totalLabel = /of (?<total>[\d,]+) completed/u.exec(
      trigger.getAttribute("aria-label") ?? "",
    )?.[1];
    const total = Number(totalLabel?.replaceAll(",", ""));

    expect(total).toBeGreaterThan(INITIAL_ROW_BUDGET);
    expect(items.length).toBeGreaterThanOrEqual(total);

    await fireEvent.click(trigger);

    const section = trigger.closest("[data-tracker-section]");
    if (!section) {
      throw new Error("Expected the trigger inside its section");
    }

    expect(section.querySelectorAll("[data-tracker-row]").length).toBeGreaterThan(0);

    await Promise.all(
      [...section.querySelectorAll('[data-shelf-heading] [aria-expanded="false"]')].map((fold) =>
        fireEvent.click(fold),
      ),
    );
    await waitFor(
      () => {
        expect(section.querySelectorAll("[data-tracker-row]")).toHaveLength(total);
      },
      { timeout: 5000 },
    );

    expect(view.queryByRole("button", { name: /^Show \d+ more/u })).toBeNull();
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
