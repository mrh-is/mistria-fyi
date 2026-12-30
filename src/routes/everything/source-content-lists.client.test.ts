import { fireEvent, within } from "@testing-library/svelte";
import { tick } from "svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { factKey } from "#lib/engine/provenance.js";
import { userState } from "#lib/stores/user-state.svelte.js";
import { renderWithFeedback } from "#lib/test-utils/render-with-feedback.js";
import type { Source, WaterType } from "#lib/types/acquisition.js";
import type { ItemId, StoreId } from "#lib/types/tracker-data.js";
import { ROW_LEAVE_MS } from "#lib/utils/row-timing.js";

import SourceContent from "./source-content.test-harness.svelte";

const sourceChecklist = await import("#lib/controllers/source-checklist.js");
const celebration = await import("#lib/effects/celebrate.js");

const setUp = async () => {
  await userState.startTrackingByHand();
  vi.spyOn(celebration, "celebrate").mockImplementation(() => {});
  vi.spyOn(celebration, "celebrateCategory").mockImplementation(() => {});
};

const renderFinishedStoreAndOpenCompleted = async () => {
  vi.spyOn(sourceChecklist, "buildSourceChecklist").mockReturnValue([
    {
      category: "almanac",
      completed: true,
      fact: factKey("almanac", "acorn"),
      id: "acorn",
      key: "acorn",
      name: "Acorn",
      obtainable: true,
      reportCategory: "almanac-item",
      sources: [{ storeId: "balor" as StoreId, type: "store" }],
      toggle: vi.fn<() => () => void>(() => vi.fn<() => void>()),
    },
    {
      category: "almanac",
      completed: false,
      fact: factKey("almanac", "anchovy"),
      id: "anchovy",
      key: "anchovy",
      name: "Anchovy",
      obtainable: true,
      reportCategory: "almanac-item",
      sources: [{ type: "fish", waterTypes: ["ocean" as WaterType] }],
      toggle: vi.fn<() => () => void>(() => vi.fn<() => void>()),
    },
  ]);
  const view = renderWithFeedback(SourceContent, { anchor: "", locale: "en" });
  await tick();
  const completed = view.getByTestId("everything-completed");
  await fireEvent.click(within(completed).getByRole("button", { name: "Completed" }));
  const finishedType = within(completed).getByRole("button", { name: "Stores" });
  return { completed, finishedType, view };
};

const expectSplitSourceTypes = async (
  view: ReturnType<typeof renderWithFeedback>,
  completed: HTMLElement,
  finishedType: HTMLElement,
) => {
  expect(finishedType).toHaveAttribute("aria-expanded", "false");
  expect(view.getByRole("button", { name: "Fishing" })).toHaveAttribute("aria-expanded", "true");
  expect(within(completed).queryByRole("button", { name: /Balor/u })).not.toBeInTheDocument();
  expect(completed.querySelector("#sources-stores")).not.toBeNull();

  await fireEvent.click(finishedType);

  expect(within(completed).getByRole("button", { name: /Balor/u })).toBeInTheDocument();
};

const openFinishedSourceByAnchor = async (
  view: ReturnType<typeof renderWithFeedback>,
  finishedType: HTMLElement,
) => {
  await fireEvent.click(finishedType);
  await view.rerender({ anchor: "sources-stores" });

  expect(finishedType).toHaveAttribute("aria-expanded", "true");

  await fireEvent.click(finishedType);
  await view.rerender({ anchor: "store-balor" });

  expect(finishedType).toHaveAttribute("aria-expanded", "true");
};

describe("source sections", () => {
  beforeEach(setUp);

  it("splits source types around a single Completed divider and opens an anchored finished source", async () => {
    const { completed, finishedType, view } = await renderFinishedStoreAndOpenCompleted();
    await expectSplitSourceTypes(view, completed, finishedType);
    await openFinishedSourceByAnchor(view, finishedType);

    expect(within(completed).getByRole("button", { name: "Uncheck Acorn" })).toBeInTheDocument();
    expect(view.container.querySelectorAll("#store-balor")).toHaveLength(1);

    await tick();

    expect(view.getAllByRole("button", { name: "Stores" })).toHaveLength(1);
  });
});

const checklistRow = (id: string, completed: boolean, sources: Source[]) => {
  const entry = {
    category: "almanac" as const,
    completed,
    fact: factKey("almanac", id),
    id,
    key: id,
    name: id,
    obtainable: true,
    reportCategory: "almanac-item" as const,
    sources,
    toggle: () => {
      entry.completed = !entry.completed;
      // Any progress change makes the page rebuild its checklist.
      userState.toggleAlmanacItem("acorn" as ItemId);
      return () => {};
    },
  };
  return entry;
};

const mockChecklist = () => {
  const anchovy = checklistRow("Anchovy", false, [
    { type: "fish", waterTypes: ["ocean" as WaterType] },
  ]);
  const bass = checklistRow("Bass", false, [{ storeId: "balor" as StoreId, type: "store" }]);
  vi.spyOn(sourceChecklist, "buildSourceChecklist").mockImplementation(() => {
    // The real checklist reads progress, which is what rebuilds it after a toggle. Each row's
    // toggle flips the acorn, so reading that entry tracks every toggle.
    void userState.state.progress.almanac.has("acorn" as ItemId);
    return [{ ...anchovy }, { ...bass }];
  });
};

describe("source checkbox labels", () => {
  beforeEach(setUp);

  it("names the Almanac variant in the source view’s checkbox label", () => {
    const sources: Source[] = [{ storeId: "balor" as StoreId, type: "store" }];
    vi.spyOn(sourceChecklist, "buildSourceChecklist").mockReturnValue([
      {
        ...checklistRow("window", false, sources),
        name: "Animated Clouds Window",
        subtitle: "Oak",
      },
      { ...checklistRow("turnip", false, sources), name: "Turnip" },
    ]);
    const view = renderWithFeedback(SourceContent, { anchor: "store-balor", locale: "en" });

    expect(
      view.getByRole("button", { name: "Check Animated Clouds Window, Oak" }),
    ).toBeInTheDocument();
    expect(view.getByRole("button", { name: "Check Turnip" })).toBeInTheDocument();
    expect(view.queryByRole("button", { name: "Check Animated Clouds Window" })).toBeNull();
  });
});

const openFishing = async (view: ReturnType<typeof renderWithFeedback>) => {
  await fireEvent.click(view.getByRole("button", { name: /Ocean/u }));
  await tick();
  return view.getByRole("button", { name: "Check Anchovy" });
};

const finishFishingWithFocus = async () => {
  mockChecklist();
  const view = renderWithFeedback(SourceContent, { anchor: "", locale: "en" });
  await tick();
  const row = await openFishing(view);
  row.focus();
  await fireEvent.click(row);
  await tick();
  return view;
};

const finishFishingBeforeHoldEnds = async () => {
  mockChecklist();
  const view = renderWithFeedback(SourceContent, { anchor: "", locale: "en" });
  await tick();
  const completed = view.getByTestId("everything-completed");
  const row = await openFishing(view);
  row.focus();
  await fireEvent.click(row);
  await tick();
  return completed;
};

describe("while a source section changes lists", () => {
  beforeEach(async () => {
    await setUp();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  });

  it("holds a finished source section, then keeps focus on a visible trigger", async () => {
    const view = await finishFishingWithFocus();

    expect(view.queryByRole("button", { name: "Fishing" })).toBeInTheDocument();

    await vi.advanceTimersByTimeAsync(ROW_LEAVE_MS);
    await tick();
    await tick();

    expect(view.queryByRole("button", { name: "Fishing" })).not.toBeInTheDocument();
    expect(document.activeElement?.matches("button[data-section-trigger]")).toBe(true);
    expect(document.activeElement?.closest("[hidden]")).toBeNull();
  });

  it("moves a finished source section to the completed list only after the hold", async () => {
    const completed = await finishFishingBeforeHoldEnds();

    expect(within(completed).queryByRole("button", { name: "Fishing" })).toBeNull();

    await vi.advanceTimersByTimeAsync(ROW_LEAVE_MS);
    await tick();
    await tick();
    await fireEvent.click(within(completed).getByRole("button", { name: "Completed" }));

    expect(within(completed).getByRole("button", { name: "Fishing" })).toBeInTheDocument();
    expect(document.activeElement?.matches("button[data-section-trigger]")).toBe(true);
    expect(document.activeElement?.closest("[hidden]")).toBeNull();
  });

  it("celebrates a source the toggle finishes, but not unticking it again", async () => {
    mockChecklist();
    const view = renderWithFeedback(SourceContent, { anchor: "", locale: "en" });
    await tick();
    await fireEvent.click(await openFishing(view));

    expect(celebration.celebrate).toHaveBeenCalledTimes(1);
    expect(celebration.celebrateCategory).not.toHaveBeenCalled();

    await fireEvent.click(view.getByRole("button", { name: "Uncheck Anchovy" }));

    expect(celebration.celebrate).toHaveBeenCalledTimes(1);
  });

  it("hides the Completed divider while no source is finished", async () => {
    mockChecklist();
    const view = renderWithFeedback(SourceContent, { anchor: "", locale: "en" });
    await tick();

    expect(view.getByTestId("everything-completed").hidden).toBe(true);
  });
});
