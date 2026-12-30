import { fireEvent, within } from "@testing-library/svelte";
import { tick } from "svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SourceChecklistRow } from "#lib/controllers/source-checklist/checklist-row.js";
import { trackerData } from "#lib/data/index.js";
import { getName } from "#lib/data/names.js";
import { MAX_HEART_LEVEL, MAX_SKILL_LEVEL, getMaxRenownLevel } from "#lib/engine/progress.js";
import { perksOfSkill } from "#lib/engine/projections/skills.js";
import type { RowArt } from "#lib/sprites/everything-sprites.js";
import { spriteUrl } from "#lib/sprites/sprite-url.js";
import type { SpriteRef } from "#lib/sprites/sprite-url.js";
import { toolbarState } from "#lib/stores/toolbar-state.svelte.js";
import { userState } from "#lib/stores/user-state.svelte.js";
import { renderWithFeedback } from "#lib/test-utils/render-with-feedback.js";
import type { StoreId, VillagerId } from "#lib/types/tracker-data.js";
import { recordKeys } from "#lib/utils/record.js";

import SourceContent from "./source-content.test-harness.svelte";

const undoToast = await import("#lib/effects/undo-toast.js");
const sourceChecklist = await import("#lib/controllers/source-checklist.js");

const [firstSkill] = recordKeys(trackerData.skills);

const expectCompletedHiddenDuringAcornSearch = async (
  view: ReturnType<typeof renderWithFeedback>,
) => {
  toolbarState.setSearchQuery("acorn");
  await tick();
  await tick();

  expect(view.getByTestId("everything-completed").hidden).toBe(true);
};

const finishSkillAndSearchForIt = async () => {
  // A finished skill still matches, so the divider stays for it.
  userState.setSkillLevel(firstSkill, MAX_SKILL_LEVEL);
  for (const perk of perksOfSkill(firstSkill)) {
    userState.togglePerk(perk);
  }
  toolbarState.setSearchQuery(getName("skills", firstSkill, "en"));
  await tick();
  await tick();
};

const adeline = "adeline" as VillagerId;
const ADELINE_HEARTS = { name: "Adeline heart level" };

const renderSources = async (anchor = "") => {
  const view = renderWithFeedback(SourceContent, { anchor, locale: "en" });
  await tick();
  return view;
};

type View = Awaited<ReturnType<typeof renderSources>>;

const search = async (query: string): Promise<void> => {
  toolbarState.setSearchQuery(query);
  // A focus repair waits for the page to settle.
  await tick();
  await tick();
};

const regionNamed = (view: View, name: string) => within(view.getByRole("region", { name }));

/** Adeline's birthday is this week, & Balor is further along with hearts. */
const renderBirthdayWeek = async () => {
  const { day, season } = trackerData.villagers[adeline].birthday;
  userState.setCalendarDate(season, day, 1);
  userState.setHeartLevel(adeline, 2);
  userState.setHeartLevel("balor" as VillagerId, 5);
  const view = await renderSources();
  return {
    birthdays: regionNamed(view, "Birthdays this week"),
    hearts: regionNamed(view, "Hearts to go"),
  };
};

const renderFullHearts = async () => {
  userState.setHeartLevel(adeline, MAX_HEART_LEVEL);
  const view = await renderSources();
  return { relationships: regionNamed(view, "Relationships"), view };
};

const settleRelationship = async (relationships: ReturnType<typeof regionNamed>): Promise<void> => {
  const settle = relationships.getByRole("button", { name: getName("ui", "best_friend", "en") });
  settle.focus();
  await fireEvent.click(settle);
};

const openCompletedVillagers = async (view: View) => {
  const completed = within(view.getByTestId("everything-completed"));
  await fireEvent.click(completed.getByRole("button", { name: "Completed" }));
  await fireEvent.click(completed.getByRole("button", { name: "Villagers" }));
  return completed;
};

const setUp = async () => {
  await userState.startTrackingByHand();
  // The registration doesn't depend on how many rows render, and rendering every row took this file
  // past its CI time budget. This per-test spy restores automatically.
  vi.spyOn(sourceChecklist, "buildSourceChecklist").mockReturnValue([
    {
      category: "almanac",
      completed: false,
      fact: "almanac/entry",
      id: "acorn",
      key: "almanac:almanac-item:acorn",
      name: "Acorn",
      obtainable: true,
      reportCategory: "almanac-item",
      sources: [{ storeId: "balor" as StoreId, type: "store" }],
      toggle: vi.fn<() => () => void>(() => vi.fn<() => void>()),
    },
  ]);
};

describe("the source view", () => {
  beforeEach(setUp);

  it("keeps the Unobtainable display control available while the source lens renders almanac rows", async () => {
    expect(toolbarState.hasAlmanacFilters).toBe(false);

    const view = renderWithFeedback(SourceContent, { anchor: "", locale: "en" });
    await tick();

    expect(toolbarState.hasAlmanacFilters).toBe(true);

    view.unmount();
    await tick();

    expect(toolbarState.hasAlmanacFilters).toBe(false);
  });

  it("leaves the mine floor record out of a search", async () => {
    const view = renderWithFeedback(SourceContent, { anchor: "", locale: "en" });
    await tick();

    expect(view.queryByText("Upper Mines")).toBeInTheDocument();

    toolbarState.setSearchQuery("acorn");
    await tick();

    expect(view.queryByText("Upper Mines")).toBeNull();
  });

  it("hides the Progress group during a search that matches nothing in it", async () => {
    const view = renderWithFeedback(SourceContent, { anchor: "", locale: "en" });
    toolbarState.setSearchQuery("acorn");
    await tick();
    await tick();

    expect(view.queryByRole("button", { name: "Progress" })).toBeNull();
  });

  it("keeps the Progress group during a search that matches a skill", async () => {
    const view = renderWithFeedback(SourceContent, { anchor: "", locale: "en" });
    toolbarState.setSearchQuery(getName("skills", firstSkill, "en"));
    await tick();
    await tick();

    expect(view.getByRole("button", { name: "Progress" })).toBeVisible();
  });

  it("hides the Completed divider when a search leaves only an empty Progress group in it", async () => {
    userState.setRenown(getMaxRenownLevel());
    const view = renderWithFeedback(SourceContent, { anchor: "", locale: "en" });
    await tick();

    expect(view.getByTestId("everything-completed").hidden).toBe(false);

    await expectCompletedHiddenDuringAcornSearch(view);
    await finishSkillAndSearchForIt();

    expect(view.getByTestId("everything-completed").hidden).toBe(false);
  });

  it("brings the Progress group back when the search clears", async () => {
    const view = renderWithFeedback(SourceContent, { anchor: "", locale: "en" });
    toolbarState.setSearchQuery("acorn");
    await tick();
    await tick();

    expect(view.queryByRole("button", { name: "Progress" })).toBeNull();

    toolbarState.setSearchQuery("");
    await tick();

    expect(view.getByRole("button", { name: "Progress" })).toBeVisible();
  });
});

describe("places & villagers in the source view", () => {
  beforeEach(setUp);

  it("hides the rows a search leaves out", async () => {
    const view = await renderSources("store-balor");
    const acorn = view.getByRole("button", { name: "Check Acorn" });
    const hearts = view.getByRole("slider", ADELINE_HEARTS);
    await search("Adeline");

    expect(acorn).not.toBeVisible();
    expect(hearts).toBeVisible();

    await search("Acorn");

    expect(hearts).not.toBeVisible();
  });

  it("keeps the same place and villager rows through search clear", async () => {
    const view = await renderSources("store-balor");
    const acorn = view.getByRole("button", { name: "Check Acorn" });
    const hearts = view.getByRole("slider", ADELINE_HEARTS);
    await search("Adeline");

    expect(acorn).toBeInTheDocument();

    await search("Acorn");

    expect(hearts).toBeInTheDocument();

    await search("");

    expect(view.getByRole("button", { name: "Check Acorn" })).toBe(acorn);
    expect(view.getByRole("slider", ADELINE_HEARTS)).toBe(hearts);
  });

  it("keeps focus on a matching villager and moves it when the query hides the record", async () => {
    const view = await renderSources();
    const heartMark = view.getByRole("slider", ADELINE_HEARTS);
    heartMark.focus();
    // A debounced search can apply after the reader has already moved focus into a record.
    await search("Adeline");

    expect(heartMark).toHaveFocus();

    await search("Acorn");

    expect(heartMark).not.toBeVisible();
    expect(view.getByRole("button", { name: "Stores" })).toHaveFocus();
  });

  it("lists this week’s birthdays apart from Hearts to go", async () => {
    const { birthdays, hearts } = await renderBirthdayWeek();

    expect(birthdays.getAllByText("Soon").length).toBeGreaterThan(0);
    expect(hearts.getAllByRole("slider")[0]).toHaveAccessibleName("Balor heart level");
  });

  it("shares editable marks between birthdays and Hearts to go", async () => {
    const showMeterUndo = vi.spyOn(undoToast, "showMeterUndo");
    const { birthdays, hearts } = await renderBirthdayWeek();
    const heartMark = hearts.getByRole("slider", ADELINE_HEARTS);
    await fireEvent.keyDown(birthdays.getByRole("slider", ADELINE_HEARTS), { key: "ArrowRight" });

    expect(heartMark).toHaveAttribute("aria-valuenow", "3");

    const edit = showMeterUndo.mock.lastCall?.[0];

    expect(edit).toMatchObject({ after: 3, before: 2 });

    edit?.undo(edit.before);
    await tick();

    expect(heartMark).toHaveAttribute("aria-valuenow", "2");
  });
});

describe("a villager with full hearts in the source view", () => {
  beforeEach(setUp);

  it("stays available until their relationship is settled", async () => {
    const { relationships, view } = await renderFullHearts();

    expect(relationships.getByRole("slider", ADELINE_HEARTS)).toHaveAttribute(
      "aria-valuenow",
      String(MAX_HEART_LEVEL),
    );
    expect(regionNamed(view, "Hearts to go").queryByRole("slider", ADELINE_HEARTS)).toBeNull();

    await settleRelationship(relationships);

    expect(view.queryByRole("region", { name: "Relationships" })).toBeNull();
    expect(view.getByRole("button", { name: "Stores" })).toHaveFocus();
  });

  it("moves to Completed once settled, & keeps the same row through a search", async () => {
    const { relationships, view } = await renderFullHearts();
    await settleRelationship(relationships);
    const completed = await openCompletedVillagers(view);
    const finishedMark = completed.getByRole("slider", ADELINE_HEARTS);

    expect(finishedMark).toBeVisible();

    await search("Acorn");

    expect(finishedMark).toBeInTheDocument();
    expect(finishedMark).not.toBeVisible();

    await search("");

    expect(completed.getByRole("slider", ADELINE_HEARTS)).toBe(finishedMark);
  });
});

const artRow = (id: string, name: string, art: RowArt): SourceChecklistRow => ({
  art,
  category: "cosmetics",
  completed: false,
  fact: `cosmetics/${id}`,
  id,
  key: `cosmetics:cosmetic:${id}`,
  name,
  obtainable: true,
  reportCategory: "cosmetic",
  sources: [{ storeId: "balor" as StoreId, type: "store" }],
  toggle: vi.fn<() => () => void>(() => vi.fn<() => void>()),
});

const renderArtRow = async (name: string, art: RowArt) => {
  await userState.startTrackingByHand();
  vi.spyOn(sourceChecklist, "buildSourceChecklist").mockReturnValue([artRow("art", name, art)]);
  const view = await renderSources("store-balor");
  return view.getByRole("button", { name: `Check ${name}` }).closest("[data-ledger-row]");
};

describe("row art in the source view", () => {
  it("shows the sprite of a row that isn't an item", async () => {
    const sprite: SpriteRef = { id: "hair_afro", kind: "cosmetics" };
    const row = await renderArtRow("Afro", { kind: "sprite", sprite });

    expect(row?.querySelector("img")).toHaveAttribute("src", spriteUrl(sprite));
  });

  it("shows a placeholder for a row the game has no art for", async () => {
    const row = await renderArtRow("Errand", { kind: "none", reason: "no art" });

    expect(row?.querySelector("img")).toBeNull();
    expect(row?.querySelector('[data-sprite-placeholder="cosmetics"]')).not.toBeNull();
  });
});
