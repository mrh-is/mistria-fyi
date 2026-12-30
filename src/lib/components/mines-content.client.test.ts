import { fireEvent, screen, within } from "@testing-library/svelte";
import { flushSync, tick } from "svelte";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import MinesContent from "#lib/components/mines-content.svelte";
import { trackerData } from "#lib/data/index.js";
import { toolbarState } from "#lib/stores/toolbar-state.svelte.js";
import { userState } from "#lib/stores/user-state.svelte.js";
import { renderWithFeedback } from "#lib/test-utils/render-with-feedback.js";

const waterQuest = trackerData.mines.seals[0].questId;

const stepDown = async (): Promise<void> => {
  await fireEvent.click(screen.getByRole("button", { name: "Go down one floor" }));
  await tick();
};

const confirm = async (name: string): Promise<void> => {
  await fireEvent.click(screen.getByRole("button", { name }));
  await tick();
};

const openBiome = async (name: string) => {
  const details = screen.getByText(name).closest("details");
  if (!details) {
    throw new Error("Expected a biome disclosure");
  }
  details.open = true;
  await fireEvent(details, new Event("toggle"));
  return within(details);
};

const cleanUp = () => {
  toolbarState.closeSearch();
  toolbarState.resetSourceFilters();
};

describe("<MinesContent> floor stepper", () => {
  beforeEach(async () => {
    await userState.startTrackingByHand();
    renderWithFeedback(MinesContent, { compact: true, locale: "en" });
  });

  afterEach(cleanUp);

  it("steps freely up to a seal", async () => {
    userState.setMineFloor(19);
    flushSync();
    await stepDown();

    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(userState.state.progress.mineFloor).toBe(20);
  });

  it("asks before stepping past an unbroken seal, and cancelling changes nothing", async () => {
    userState.setMineFloor(20);
    flushSync();
    await stepDown();

    expect(screen.getByRole("alertdialog")).not.toBeNull();
    expect(userState.state.progress.mineFloor).toBe(20);

    await confirm("Never mind");

    expect(userState.state.progress.mineFloor).toBe(20);
  });

  it("records only the floor on “just this item”", async () => {
    userState.setMineFloor(20);
    flushSync();
    await stepDown();
    await confirm("Yes, just this one");

    expect(userState.state.progress.mineFloor).toBe(21);
    expect(userState.state.progress.questStates[waterQuest]).toBeUndefined();
  });

  it("records the seal's quest too on “prerequisites too”", async () => {
    userState.setMineFloor(20);
    flushSync();
    await stepDown();
    await confirm("Yes, and prerequisites too");

    expect(userState.state.progress.mineFloor).toBe(21);
    expect(userState.state.progress.questStates[waterQuest]).toBe("completed");
  });

  it("puts the field back when a typed jump past a seal is cancelled", async () => {
    const input = screen.getByRole<HTMLInputElement>("spinbutton");
    await fireEvent.change(input, { target: { value: "30" } });
    await tick();

    expect(screen.getByRole("alertdialog")).not.toBeNull();
    expect(input.value).toBe("0");

    await confirm("Never mind");

    expect(userState.state.progress.mineFloor).toBe(0);
  });
});

describe("mines depth chart", () => {
  beforeEach(async () => {
    userState.resetAll();
    await userState.startTrackingByHand();
    renderWithFeedback(MinesContent, { locale: "en" });
  });

  afterEach(cleanUp);

  it("uses ten-floor keyboard steps and prompts before crossing a seal", async () => {
    const slider = screen.getByRole("slider", { name: "Deepest floor" });
    await fireEvent.keyDown(slider, { key: "PageUp" });

    expect(slider).toHaveAttribute("aria-valuenow", "10");

    await fireEvent.keyDown(slider, { key: "PageUp" });

    expect(slider).toHaveAttribute("aria-valuenow", "20");

    await fireEvent.keyDown(slider, { key: "PageUp" });

    expect(screen.getByRole("alertdialog")).toBeInTheDocument();

    await confirm("Never mind");

    expect(slider).toHaveAttribute("aria-valuenow", "20");
  });

  it("keeps unlearned spells and unreached biome names off the page", () => {
    expect(screen.getAllByText("A spell you haven’t found")).toHaveLength(5);
    expect(screen.queryByText("Upper Mines")).toBeNull();
    expect(screen.getByText("20–39")).toBeInTheDocument();
  });

  it("reveals a single covered spell", async () => {
    await fireEvent.click(screen.getAllByRole("button", { name: "Reveal spoiler" })[0]);

    expect(screen.getByRole("button", { name: "Check Dragon's Breath" })).toHaveFocus();
    expect(screen.getAllByText("A spell you haven’t found")).toHaveLength(4);
  });

  it("keeps a revealed spell's prerequisite confirmation", async () => {
    await fireEvent.click(screen.getAllByRole("button", { name: "Reveal spoiler" })[0]);
    await fireEvent.click(screen.getByRole("button", { name: "Check Dragon's Breath" }));

    expect(screen.getByRole("alertdialog")).toBeInTheDocument();

    await confirm("Yes, just this one");

    expect(screen.getByRole("button", { name: "Uncheck Dragon's Breath" })).toBeInTheDocument();
    expect(userState.state.progress.mineFloor).toBe(0);
    expect(userState.state.showSpoilers).toBe(false);
  });

  it("can find and record a gated spell with Show spoilers enabled", async () => {
    userState.toggleShowSpoilers();
    toolbarState.setSearchQuery("Full Restore");
    flushSync();
    await fireEvent.click(screen.getByRole("button", { name: "Check Full Restore" }));

    expect(screen.getByRole("button", { name: "Uncheck Full Restore" })).toBeInTheDocument();
    expect(userState.state.progress.mineFloor).toBe(0);
  });

  it("updates a reached biome’s counts when a ledger entry is checked off", async () => {
    userState.setMineFloor(19);
    flushSync();
    const biome = await openBiome("Upper Mines");
    const before = Number(biome.getByText(/^[0-9]+ to do$/u).textContent.replace(" to do", ""));
    await fireEvent.click(biome.getAllByRole("button", { name: /^Check (?!spoilered)/u })[0]);

    expect(biome.getByText(`${before - 1} to do`)).toBeInTheDocument();
  });

  it("reports matching biome entries hidden by source filters", () => {
    userState.setMineFloor(39);
    toolbarState.setSearchQuery("Cherry Smoothie");
    flushSync();

    expect(toolbarState.pageSearchCount.visible).toBeGreaterThan(0);

    toolbarState.hideAllSourceFilters();
    flushSync();
    const { filtered, visible } = toolbarState.pageSearchCount;

    expect(visible).toBe(0);
    expect(filtered.todo + filtered.notNow).toBeGreaterThan(0);
  });
});
