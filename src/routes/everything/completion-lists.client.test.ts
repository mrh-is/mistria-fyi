import { fireEvent, within } from "@testing-library/svelte";
import { tick } from "svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { trackerData } from "#lib/data/index.js";
import { getName } from "#lib/data/names.js";
import { MAX_SKILL_LEVEL, getMaxMineFloor, getMaxRenownLevel } from "#lib/engine/progress.js";
import { perksOfSkill } from "#lib/engine/projections/skills.js";
import type { QuestRow, QuestSection } from "#lib/presentation/quest-sections.js";
import { toolbarState } from "#lib/stores/toolbar-state.svelte.js";
import { userState } from "#lib/stores/user-state.svelte.js";
import { renderWithFeedback } from "#lib/test-utils/render-with-feedback.js";
import { requireFixture } from "#lib/test-utils/require-fixture.js";
import type { ItemId, QuestType, SkillId, SpellId } from "#lib/types/tracker-data.js";
import { ROW_LEAVE_MS } from "#lib/utils/row-timing.js";

import CompletionLists from "./completion-lists.test-harness.svelte";

const celebration = await import("#lib/effects/celebrate.js");
const questSections = await import("#lib/presentation/quest-sections.js");

const setUp = async () => {
  await userState.startTrackingByHand();
  vi.spyOn(celebration, "celebrate").mockImplementation(() => {});
  vi.spyOn(celebration, "celebrateCategory").mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
};

const finishRowLeaving = async () => {
  await vi.advanceTimersByTimeAsync(ROW_LEAVE_MS);
  await tick();
  // A focus repair waits for the page to settle.
  await tick();
};

const expectCategoryOpenThenCollapse = async (
  view: ReturnType<typeof renderWithFeedback>,
  trigger: HTMLElement,
) => {
  expect(trigger.querySelector(".font-data")).not.toBeNull();
  expect(trigger).toHaveAttribute("aria-expanded", "true");

  await fireEvent.click(trigger);

  expect(trigger).toHaveAttribute("aria-expanded", "false");
  expect(view.queryByRole("button", { name: /^Artifacts,/u })).not.toBeInTheDocument();
};

const renderCompletedSpellsAndRenown = async () => {
  for (const id of Object.keys(trackerData.mines.spells)) {
    userState.toggleSpell(id as SpellId);
  }
  userState.setRenown(getMaxRenownLevel());
  userState.toggleAlmanacItem("acorn" as ItemId);
  const view = renderWithFeedback(CompletionLists, {
    categories: ["almanac", "mines", "renown"],
  });
  await tick();

  const completed = view.getByTestId("everything-completed");
  return { completed, view };
};

const expectCompletedAndOutstandingCategories = (
  view: ReturnType<typeof renderWithFeedback>,
  completed: HTMLElement,
) => {
  // One completed item doesn't finish an almanac section or create an empty completed category.
  expect(within(completed).queryByRole("button", { name: "Almanac" })).not.toBeInTheDocument();

  const finishedMines = within(completed).getByRole("button", { name: "Mines" });

  expect(finishedMines).toHaveAttribute("aria-expanded", "false");

  const activeMines = view
    .getAllByRole("button", { name: "Mines" })
    .find((button) => !completed.contains(button));

  expect(activeMines).toHaveAttribute("aria-expanded", "true");
  expect(view.getAllByRole("button", { name: "Renown" })).toHaveLength(1);
  expect(completed.contains(view.getByRole("button", { name: "Renown" }))).toBe(true);

  return finishedMines;
};

const openFinishedMines = async (completed: HTMLElement, finishedMines: HTMLElement) => {
  await fireEvent.click(finishedMines);

  expect(within(completed).getByRole("button", { name: /^Magic Spells,/u })).toBeInTheDocument();
  expect(within(completed).queryByText(/Current floor/u)).not.toBeInTheDocument();
};

const renderMaxLevelSkillWithPerksLeft = () => {
  const id = Object.keys(trackerData.skills)[0] as SkillId;
  const name = getName("skills", id, "en");
  const perks = perksOfSkill(id);

  expect(perks.length).toBeGreaterThan(0);

  userState.setSkillLevel(id, MAX_SKILL_LEVEL);
  const view = renderWithFeedback(CompletionLists, { categories: ["skills"] });
  const completed = view.getByTestId("everything-completed");

  expect(within(completed).queryByRole("button", { name: "Skills" })).not.toBeInTheDocument();

  return { completed, name, perks, view };
};

const finishSkillAndCheckCompletedList = async (
  name: string,
  perks: ReturnType<typeof perksOfSkill>,
  completed: HTMLElement,
) => {
  for (const perk of perks) {
    userState.togglePerk(perk);
  }
  await finishRowLeaving();
  const finishedSkills = within(completed).getByRole("button", { name: "Skills" });

  expect(finishedSkills).toHaveAttribute("aria-expanded", "false");

  await fireEvent.click(finishedSkills);

  expect(within(completed).getAllByRole("listitem")).toHaveLength(1);
  expect(
    within(within(completed).getByRole("listitem")).getByText(name, { exact: true }),
  ).toBeInTheDocument();
};

describe("completion lists", () => {
  beforeEach(setUp);

  it("opens incomplete categories, supports collapse, and resets after a fresh mount", async () => {
    const view = renderWithFeedback(CompletionLists, { categories: ["almanac"] });
    const trigger = view.getByRole("button", { name: "Almanac" });
    await expectCategoryOpenThenCollapse(view, trigger);

    await fireEvent.click(trigger);

    expect(trigger).toHaveAttribute("aria-expanded", "true");

    await fireEvent.click(trigger);
    view.unmount();
    const fresh = renderWithFeedback(CompletionLists, { categories: ["almanac"] });

    expect(fresh.getByRole("button", { name: "Almanac" })).toHaveAttribute("aria-expanded", "true");
  });

  it("gathers complete sections into the completed list and moves a reopened section back", async () => {
    const { completed, view } = await renderCompletedSpellsAndRenown();
    const finishedMines = expectCompletedAndOutstandingCategories(view, completed);
    await openFinishedMines(completed, finishedMines);

    userState.toggleSpell(Object.keys(trackerData.mines.spells)[0] as SpellId);
    await finishRowLeaving();

    expect(within(completed).queryByRole("button", { name: "Mines" })).not.toBeInTheDocument();
    expect(view.getByRole("button", { name: /^Magic Spells,/u })).toBeInTheDocument();

    await tick();

    expect(toolbarState.hasAlmanacFilters).toBe(true);
  });

  it("partitions compact skill records only after both their level and perks are finished", async () => {
    const { completed, name, perks, view } = renderMaxLevelSkillWithPerksLeft();
    await finishSkillAndCheckCompletedList(name, perks, completed);

    userState.togglePerk(perks[0]);
    await finishRowLeaving();

    expect(within(completed).queryByRole("button", { name: "Skills" })).not.toBeInTheDocument();
    expect(
      within(view.getByRole("list", { name: "Skills ledger" })).getByText(name, {
        exact: true,
      }),
    ).toBeInTheDocument();
  });
});

const nextFrame = async (): Promise<void> => {
  const { promise, resolve } = Promise.withResolvers<void>();
  requestAnimationFrame(() => {
    resolve();
  });
  await promise;
};

const expectFocusOnRenderedTrigger = () => {
  const active = document.activeElement;

  expect(active?.matches("button[data-section-trigger]")).toBe(true);
  expect(active?.closest("[hidden]")).toBeNull();
};

const prepareLastSpell = () => {
  // Reaching the mines' last floors unmasks every spell, so a toggle needs no spoiler confirmation.
  userState.setMineFloor(getMaxMineFloor() - 1);
  const spells = Object.keys(trackerData.mines.spells) as SpellId[];
  for (const id of spells.slice(1)) {
    userState.toggleSpell(id);
  }
  return spells[0];
};

const renderWithLastSpellOpen = async () => {
  const spell = prepareLastSpell();
  const view = renderWithFeedback(CompletionLists, { categories: ["mines"] });
  await tick();
  const trigger = view.getByRole("button", { name: /^Magic Spells,/u });
  await fireEvent.click(trigger);
  await tick();
  const section = requireFixture(
    trigger.closest<HTMLElement>("[data-tracker-section]"),
    "Magic Spells has no section",
  );
  const row = within(section).getByRole("button", {
    name: `Check ${getName("spells", spell, "en")}`,
  });
  return { row, section, view };
};

const finishSpellAndWaitJustBeforeRowLeaves = async () => {
  const { row, section, view } = await renderWithLastSpellOpen();
  row.focus();
  await fireEvent.click(row);
  await vi.advanceTimersByTimeAsync(ROW_LEAVE_MS - 1);
  await tick();
  return { section, view };
};

describe("while a section changes lists", () => {
  beforeEach(setUp);

  it("holds a finished section until its row leaves, then keeps focus on a visible trigger", async () => {
    const { row, section } = await renderWithLastSpellOpen();
    row.focus();
    await fireEvent.click(row);
    await nextFrame();
    await vi.advanceTimersByTimeAsync(ROW_LEAVE_MS - 1);
    await tick();

    expect(section.hidden).toBe(false);

    await finishRowLeaving();

    expect(section.hidden).toBe(true);

    expectFocusOnRenderedTrigger();
  });

  it("keeps a section in one list during the hold when completed sections are shown", async () => {
    const { section, view } = await finishSpellAndWaitJustBeforeRowLeaves();

    expect(view.getAllByRole("button", { name: /^Magic Spells,/u })).toHaveLength(1);
    expect(section.hidden).toBe(false);

    await finishRowLeaving();

    expect(section.hidden).toBe(true);
    expect(
      within(view.getByTestId("everything-completed")).getByRole("button", {
        name: "Mines",
      }),
    ).toBeInTheDocument();

    expectFocusOnRenderedTrigger();
  });

  it("moves sections at once when progress is replaced rather than toggled", async () => {
    userState.setRenown(getMaxRenownLevel());
    const view = renderWithFeedback(CompletionLists, { categories: ["renown"] });
    await tick();
    const completed = view.getByTestId("everything-completed");

    expect(within(completed).getByRole("button", { name: "Renown" })).toBeInTheDocument();

    userState.resetProgress();
    await tick();
    await tick();

    expect(within(completed).queryByRole("button", { name: "Renown" })).toBeNull();
    expect(view.getByRole("button", { name: "Renown" })).toBeInTheDocument();
  });

  it("keeps focus on a visible trigger when a compact record finishes", async () => {
    const view = renderWithFeedback(CompletionLists, { categories: ["mines", "renown"] });
    await tick();
    const input = view.getByRole("spinbutton", { name: /floor/iu });
    input.focus();
    userState.setMineFloor(getMaxMineFloor());
    await finishRowLeaving();

    expect(input.isConnected).toBe(false);

    expectFocusOnRenderedTrigger();
  });
});

const section = (questType: QuestType, completed: boolean): QuestSection => ({
  questType,
  rows: [
    {
      completed,
      displayName: `${questType} craving`,
      id: `${questType}-craving`,
      kind: "craving",
      subtitle: "",
      villagerId: "adeline",
    } as unknown as QuestRow,
  ],
});

const renderFinishedQuests = async () => {
  vi.spyOn(questSections, "buildQuestSections").mockReturnValue([
    section("fetch", true),
    section("crown", false),
  ]);
  const view = renderWithFeedback(CompletionLists, { categories: ["quests"] });
  await tick();
  const completed = view.getByTestId("everything-completed");
  const finished = within(completed).getByRole("button", { name: "Quests" });
  await fireEvent.click(finished);
  await tick();
  return { completed, finished, view };
};

const renderCompletedLockedQuest = async () => {
  vi.spyOn(questSections, "buildQuestSections").mockReturnValue([
    section("fetch", false),
    section("crown", true),
  ]);
  const view = renderWithFeedback(CompletionLists, { categories: ["quests"] });
  await tick();
  const outstanding = view.container.querySelector("#category-quests")?.closest("section");
  const requiredOutstanding = requireFixture(outstanding, "Quests has no outstanding group");
  return { requiredOutstanding, view };
};

describe("locked quest sections", () => {
  beforeEach(setUp);

  it("moves a finished locked section to the completed list when it's revealed", async () => {
    const { requiredOutstanding, view } = await renderCompletedLockedQuest();
    await fireEvent.click(within(requiredOutstanding).getByRole("button", { name: "Not now" }));
    await fireEvent.click(
      within(requiredOutstanding).getByRole("button", { name: "Reveal spoiler" }),
    );
    await tick();

    expect(
      within(requiredOutstanding).queryByRole("button", { name: /^Crown Requests,/u }),
    ).toBeNull();

    const completed = view.getByTestId("everything-completed");
    await fireEvent.click(within(completed).getByRole("button", { name: "Quests" }));
    await tick();

    expect(
      within(completed).getByRole("button", { name: /^Crown Requests,/u }),
    ).toBeInTheDocument();
  });

  it("leaves a locked section out of the completed list", async () => {
    const { finished } = await renderFinishedQuests();
    const group = finished.closest("section");
    const requiredGroup = requireFixture(group, "Quests has no group");

    expect(within(requiredGroup).queryByRole("button", { name: "Reveal spoiler" })).toBeNull();
    expect(
      within(requiredGroup).getByRole("button", {
        name: (name) => name.startsWith("Fetch quests"),
      }),
    ).toBeInTheDocument();
  });

  it("keeps a category outstanding when only its locked sections remain", async () => {
    const { completed, view } = await renderFinishedQuests();
    const outstanding = view
      .getAllByRole("button", { name: "Quests" })
      .find((button) => !completed.contains(button))
      ?.closest("section");
    const requiredOutstanding = requireFixture(outstanding, "Quests has no outstanding group");
    await fireEvent.click(within(requiredOutstanding).getByRole("button", { name: "Not now" }));

    expect(
      within(requiredOutstanding).getAllByRole("button", { name: "Reveal spoiler" }),
    ).toHaveLength(1);
    expect(
      within(requiredOutstanding).queryByRole("button", {
        name: (name) => name.startsWith("Fetch quests"),
      }),
    ).toBeNull();
  });
});
