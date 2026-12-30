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
import type { ItemId, QuestType, SkillId, SpellId } from "#lib/types/tracker-data.js";
import { createDeferred } from "#lib/utils/deferred.js";
import { ROW_LEAVE_MS } from "#lib/utils/row-timing.js";

import CompletionLists from "./completion-lists.test-harness.svelte";

const questSections = await import("#lib/presentation/quest-sections.js");
const celebration = await import("#lib/effects/celebrate.js");

const finishRowLeaving = async () => {
  await vi.advanceTimersByTimeAsync(ROW_LEAVE_MS);
  await tick();
  // A focus repair waits for the page to settle.
  await tick();
};

const nextFrame = async (): Promise<void> => {
  const { promise, resolve } = createDeferred<undefined>();
  requestAnimationFrame(() => {
    resolve(undefined);
  });
  await promise;
};

const expectFocusOnRenderedTrigger = () => {
  const active = document.activeElement;

  expect(active?.matches("button[data-section-trigger]")).toBe(true);
  expect(active?.closest("[hidden]")).toBeNull();
};

const requireSection = (element: Element | null | undefined, selector: string): HTMLElement => {
  const section = element?.closest<HTMLElement>(selector);
  if (!section) {
    throw new Error(`Expected ${selector}`);
  }
  return section;
};

const spellIds = Object.keys(trackerData.mines.spells) as SpellId[];

/** Reaching the mines' last floors unmasks every spell, so a toggle needs no confirmation. */
const learnAllButFirstSpell = (): void => {
  userState.setMineFloor(getMaxMineFloor() - 1);
  for (const id of spellIds.slice(1)) {
    userState.toggleSpell(id);
  }
};

const renderWithLastSpellOpen = async () => {
  learnAllButFirstSpell();
  const view = renderWithFeedback(CompletionLists, { categories: ["mines"] });
  await tick();
  const trigger = view.getByRole("button", { name: /^Magic Spells,/u });
  await fireEvent.click(trigger);
  await tick();
  const spells = requireSection(trigger, "[data-tracker-section]");
  const row = within(spells).getByRole("button", {
    name: `Check ${getName("spells", spellIds[0], "en")}`,
  });
  return { row, spells, view };
};

/** Every spell is learned & renown is full, so Mines is part finished & Renown is done. */
const renderPartFinished = async () => {
  for (const id of spellIds) {
    userState.toggleSpell(id);
  }
  userState.setRenown(getMaxRenownLevel());
  userState.toggleAlmanacItem("acorn" as ItemId);
  const view = renderWithFeedback(CompletionLists, { categories: ["almanac", "mines", "renown"] });
  await tick();
  return { completed: view.getByTestId("everything-completed"), view };
};

const [skillId] = Object.keys(trackerData.skills) as SkillId[];
const skillName = getName("skills", skillId, "en");
const [lastPerk, ...otherPerks] = perksOfSkill(skillId);

/** A skill at its top level with one perk left. */
const renderWithLastPerk = () => {
  userState.setSkillLevel(skillId, MAX_SKILL_LEVEL);
  for (const perk of otherPerks) {
    userState.togglePerk(perk);
  }
  const view = renderWithFeedback(CompletionLists, { categories: ["skills"] });
  return { completed: within(view.getByTestId("everything-completed")), view };
};

/** The category's button on the page itself rather than under Completed. */
const outstandingButton = (view: ReturnType<typeof renderWithFeedback>, name: string) => {
  const completed = view.getByTestId("everything-completed");
  return view.getAllByRole("button", { name }).find((button) => !completed.contains(button));
};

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

const outstandingQuests = (view: ReturnType<typeof renderWithFeedback>) =>
  within(requireSection(outstandingButton(view, "Quests"), "section"));

const focusAndClick = async (element: HTMLElement): Promise<void> => {
  element.focus();
  await fireEvent.click(element);
};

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
  return { finished, view };
};

const setUp = async () => {
  await userState.startTrackingByHand();
  vi.spyOn(celebration, "celebrate").mockReturnValue(undefined);
  vi.spyOn(celebration, "celebrateCategory").mockReturnValue(undefined);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
};

describe("completion lists", () => {
  beforeEach(setUp);

  it("opens incomplete categories & lets them collapse", async () => {
    const view = renderWithFeedback(CompletionLists, { categories: ["almanac"] });
    const trigger = view.getByRole("button", { name: "Almanac" });

    expect(trigger.querySelector(".font-data")).not.toBeNull();
    expect(trigger).toHaveAttribute("aria-expanded", "true");

    await fireEvent.click(trigger);

    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(view.queryByRole("button", { name: /^Artifacts,/u })).not.toBeInTheDocument();

    await fireEvent.click(trigger);

    expect(trigger).toHaveAttribute("aria-expanded", "true");
  });

  it("opens a collapsed category again after a fresh mount", async () => {
    const view = renderWithFeedback(CompletionLists, { categories: ["almanac"] });
    await fireEvent.click(view.getByRole("button", { name: "Almanac" }));
    view.unmount();
    const fresh = renderWithFeedback(CompletionLists, { categories: ["almanac"] });

    expect(fresh.getByRole("button", { name: "Almanac" })).toHaveAttribute("aria-expanded", "true");
  });

  it("gathers complete sections into the completed list", async () => {
    const { completed, view } = await renderPartFinished();

    // One completed item doesn't finish an almanac section or create an empty completed category.
    expect(within(completed).queryByRole("button", { name: "Almanac" })).not.toBeInTheDocument();
    expect(within(completed).getByRole("button", { name: "Mines" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(outstandingButton(view, "Mines")).toHaveAttribute("aria-expanded", "true");
    expect(outstandingButton(view, "Renown")).toBeUndefined();
    expect(within(completed).getByRole("button", { name: "Renown" })).toBeInTheDocument();
  });

  it("shows only a category's finished sections in the completed list", async () => {
    const { completed } = await renderPartFinished();
    await fireEvent.click(within(completed).getByRole("button", { name: "Mines" }));

    expect(within(completed).getByRole("button", { name: /^Magic Spells,/u })).toBeInTheDocument();
    expect(within(completed).queryByText(/Current floor/u)).not.toBeInTheDocument();
  });

  it("moves a reopened section back", async () => {
    const { completed, view } = await renderPartFinished();
    userState.toggleSpell(spellIds[0]);
    await finishRowLeaving();

    expect(within(completed).queryByRole("button", { name: "Mines" })).not.toBeInTheDocument();
    expect(view.getByRole("button", { name: /^Magic Spells,/u })).toBeInTheDocument();
    expect(toolbarState.hasAlmanacFilters).toBe(true);
  });

  it("keeps a skill outstanding until its perks are finished too", async () => {
    const { completed, view } = renderWithLastPerk();

    expect(otherPerks.length).toBeGreaterThan(0);
    expect(completed.queryByRole("button", { name: "Skills" })).not.toBeInTheDocument();

    await fireEvent.click(
      view.getByRole("button", { name: new RegExp(`^${skillName} perks,`, "u") }),
    );
    await fireEvent.click(
      view.getByRole("button", { name: `Check ${getName("perks", lastPerk, "en")}` }),
    );
    await finishRowLeaving();

    expect(userState.state.progress.unlockedPerks.has(lastPerk)).toBe(true);
    expect(completed.getByRole("button", { name: "Skills" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });

  it("shows a finished skill's record, & moves it back when a perk is unticked", async () => {
    const { completed, view } = renderWithLastPerk();
    userState.togglePerk(lastPerk);
    await finishRowLeaving();
    await fireEvent.click(completed.getByRole("button", { name: "Skills" }));

    expect(completed.getAllByRole("slider")).toHaveLength(1);
    expect(completed.getByRole("heading", { name: skillName })).toBeInTheDocument();

    userState.togglePerk(lastPerk);
    await finishRowLeaving();

    expect(completed.queryByRole("button", { name: "Skills" })).not.toBeInTheDocument();
    expect(
      within(view.getByRole("list", { name: "Skills ledger" })).getByText(skillName, {
        exact: true,
      }),
    ).toBeInTheDocument();
  });
});

describe("while a section changes lists", () => {
  beforeEach(setUp);

  it("holds a finished section until its row leaves, then keeps focus on a visible trigger", async () => {
    const { row, spells } = await renderWithLastSpellOpen();
    await focusAndClick(row);
    await nextFrame();
    await vi.advanceTimersByTimeAsync(ROW_LEAVE_MS - 1);
    await tick();

    expect(spells.hidden).toBe(false);

    await finishRowLeaving();

    expect(spells.hidden).toBe(true);

    expectFocusOnRenderedTrigger();
  });

  it("keeps a section in one list during the hold when completed sections are shown", async () => {
    const { row, spells, view } = await renderWithLastSpellOpen();
    await focusAndClick(row);
    await vi.advanceTimersByTimeAsync(ROW_LEAVE_MS - 1);
    await tick();

    expect(view.getAllByRole("button", { name: /^Magic Spells,/u })).toHaveLength(1);
    expect(spells.hidden).toBe(false);

    await finishRowLeaving();

    expect(spells.hidden).toBe(true);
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

const renderCrownLocked = async () => {
  vi.spyOn(questSections, "buildQuestSections").mockReturnValue([
    section("fetch", false),
    section("crown", true),
  ]);
  const view = renderWithFeedback(CompletionLists, { categories: ["quests"] });
  await tick();
  return view;
};

describe("locked quest sections", () => {
  beforeEach(setUp);

  it("moves a finished locked section to the completed list when it's revealed", async () => {
    const view = await renderCrownLocked();
    const outstanding = outstandingQuests(view);
    await fireEvent.click(outstanding.getByRole("button", { name: "Not now" }));
    await fireEvent.click(outstanding.getByRole("button", { name: "Reveal spoiler" }));
    await tick();

    expect(outstanding.queryByRole("button", { name: /^Crown Requests,/u })).toBeNull();

    const completed = within(view.getByTestId("everything-completed"));
    await fireEvent.click(completed.getByRole("button", { name: "Quests" }));

    expect(completed.getByRole("button", { name: /^Crown Requests,/u })).toBeInTheDocument();
  });

  it("leaves a locked section out of the completed list", async () => {
    const { finished } = await renderFinishedQuests();
    const group = requireSection(finished, "section");

    expect(within(group).queryByRole("button", { name: "Reveal spoiler" })).toBeNull();
    expect(
      within(group).getByRole("button", { name: (name) => name.startsWith("Fetch quests") }),
    ).toBeInTheDocument();
  });

  it("keeps a category outstanding when only its locked sections remain", async () => {
    const { view } = await renderFinishedQuests();
    const outstanding = outstandingQuests(view);
    await fireEvent.click(outstanding.getByRole("button", { name: "Not now" }));

    expect(outstanding.getAllByRole("button", { name: "Reveal spoiler" })).toHaveLength(1);
    expect(
      outstanding.queryByRole("button", { name: (name) => name.startsWith("Fetch quests") }),
    ).toBeNull();
  });
});
