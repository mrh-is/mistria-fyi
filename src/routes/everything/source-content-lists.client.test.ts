import { fireEvent, within } from "@testing-library/svelte";
import { tick } from "svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { LEDGER_ARRIVAL_EVENT, LEDGER_MOUNT_EVENT } from "#lib/components/ledger/ledger-context.js";
import { NAME_CHUNKS, loadNames } from "#lib/data/names.js";
import { factKey } from "#lib/engine/provenance.js";
import { toolbarState } from "#lib/stores/toolbar-state.svelte.js";
import { userState } from "#lib/stores/user-state.svelte.js";
import { renderWithFeedback } from "#lib/test-utils/render-with-feedback.js";
import type { Source, WaterType } from "#lib/types/acquisition.js";
import type { ItemId, StoreId } from "#lib/types/tracker-data.js";
import { ROW_LEAVE_MS } from "#lib/utils/row-timing.js";

import SourceContent from "./source-content.test-harness.svelte";

const undoToast = await import("#lib/effects/undo-toast.js");
const celebration = await import("#lib/effects/celebrate.js");
const sourceChecklist = await import("#lib/controllers/source-checklist.js");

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

const OCEAN: Source = { type: "fish", waterTypes: ["ocean" as WaterType] };
const RIVER: Source = { type: "fish", waterTypes: ["river" as WaterType] };
const BOTH_WATERS: Source = {
  type: "fish",
  waterTypes: ["ocean" as WaterType, "river" as WaterType],
};
const STORE: Source = { storeId: "balor" as StoreId, type: "store" };
const WINTER_OCEAN: Source = { ...OCEAN, availability: { seasons: ["winter"], type: "season" } };
const SUMMER_RIVER: Source = { ...RIVER, availability: { seasons: ["summer"], type: "season" } };

type Rows = ReturnType<typeof sourceChecklist.buildSourceChecklist>;

const mockRows = (...rows: Rows): void => {
  vi.spyOn(sourceChecklist, "buildSourceChecklist").mockReturnValue(rows);
};

const copyRow = (entry: Rows[number]): Rows[number] => ({ ...entry });

/** A checklist that rebuilds after a toggle. The real one does because it reads progress. */
const mockLiveRows = (...rows: Rows): void => {
  vi.spyOn(sourceChecklist, "buildSourceChecklist").mockImplementation(({ progress }) =>
    progress.almanac.size < 0 ? [] : rows.map((entry) => copyRow(entry)),
  );
};

const mockChecklist = (): void => {
  mockLiveRows(checklistRow("Anchovy", false, [OCEAN]), checklistRow("Bass", false, [STORE]));
};

const renderSources = async (anchor = "") => {
  const view = renderWithFeedback(SourceContent, { anchor, locale: "en" });
  await tick();
  return view;
};

type View = Awaited<ReturnType<typeof renderSources>>;

const completedFold = (view: View) => within(view.getByTestId("everything-completed"));

const requireElement = (root: ParentNode, selector: string): HTMLElement => {
  const element = root.querySelector<HTMLElement>(selector);
  if (!element) {
    throw new Error(`Expected ${selector}`);
  }
  return element;
};

const factsIn = (place: Element) => place.querySelectorAll("[data-ledger-fact]");

const openFishing = async (view: View) => {
  await fireEvent.click(view.getByRole("button", { name: /Ocean/u }));
  await tick();
  return view.getByRole("button", { name: "Check Anchovy" });
};

const setUp = async () => {
  // Happy DOM has no viewport layout. Put the small fixture's places in view so these tests
  // can exercise their disclosures, counts, and rows. Playwright covers real viewport mounting.
  vi.stubGlobal(
    "IntersectionObserver",
    class extends IntersectionObserver {
      readonly notify: IntersectionObserverCallback;

      constructor(notify: IntersectionObserverCallback) {
        super(notify);
        this.notify = notify;
      }

      override observe(target: Element): void {
        this.notify(
          [
            {
              boundingClientRect: new DOMRect(0, 0, 320, 49),
              isIntersecting: true,
              target,
            } as IntersectionObserverEntry,
          ],
          this,
        );
      }
    },
  );
  await userState.startTrackingByHand();
  vi.spyOn(celebration, "celebrate").mockReturnValue(undefined);
  vi.spyOn(celebration, "celebrateCategory").mockReturnValue(undefined);
};

/** A store whose To do rows can also be fished, & whose Completed row can also be gathered. */
const renderStoreColumns = async () => {
  mockRows(
    checklistRow("Anchovy", false, [STORE, OCEAN]),
    checklistRow("Apple", false, [STORE]),
    checklistRow("Acorn", true, [STORE, { type: "forage" }]),
  );
  const view = await renderSources();
  const place = within(await view.findByRole("region", { name: "Balor's Wagon" }));
  await fireEvent.click(place.getByRole("button", { name: "Balor's Wagon" }));
  return {
    completed: place.getByText("Completed", { exact: true }).closest("details"),
    fishing: place.getByRole("button", { name: "Highlight rows from Fishing" }),
    place,
  };
};

/** Stores is finished & Fishing isn't, with the Completed fold open. */
const renderFinishedStore = async () => {
  mockRows(checklistRow("Acorn", true, [STORE]), checklistRow("Anchovy", false, [OCEAN]));
  const view = await renderSources();
  const completed = completedFold(view);
  await fireEvent.click(completed.getByRole("button", { name: "Completed" }));
  return { completed, stores: completed.getByRole("button", { name: "Stores" }), view };
};

const renderLinkedStore = async () => {
  mockRows(checklistRow("Acorn", true, [STORE]), checklistRow("Anchovy", false, [OCEAN]));
  const view = await renderSources("store-balor");
  const completed = completedFold(view);
  return {
    fold: completed.getByRole("button", { name: "Completed" }),
    stores: completed.getByRole("button", { name: "Stores" }),
    view,
  };
};

describe("source content lists", () => {
  beforeEach(setUp);

  it("splits source types around a single Completed divider", async () => {
    const { completed, stores, view } = await renderFinishedStore();

    expect(stores).toHaveAttribute("aria-expanded", "false");
    expect(view.getByRole("button", { name: "Fishing" })).toHaveAttribute("aria-expanded", "true");
    expect(completed.queryByRole("button", { name: /Balor/u })).not.toBeInTheDocument();
    expect(view.container.querySelector("#sources-stores")).not.toBeNull();

    await fireEvent.click(stores);

    expect(completed.getByRole("button", { name: /Balor/u })).toBeInTheDocument();
  });

  it.each(["sources-stores", "store-balor"])(
    "opens a finished source a link names: %s",
    async (anchor) => {
      const { stores, view } = await renderFinishedStore();
      await view.rerender({ anchor });

      expect(stores).toHaveAttribute("aria-expanded", "true");
    },
  );

  it("renders a finished source once, with its rows, when a link opens it", async () => {
    const { completed, view } = await renderFinishedStore();
    await view.rerender({ anchor: "store-balor" });
    await tick();

    expect(completed.getByRole("button", { name: "Uncheck Acorn" })).toBeInTheDocument();
    expect(view.container.querySelectorAll("#store-balor")).toHaveLength(1);
    expect(view.getAllByRole("button", { name: "Stores" })).toHaveLength(1);
  });

  it("lets the reader fold Completed after a link into it", async () => {
    const { fold, stores } = await renderLinkedStore();

    expect(fold).toHaveAttribute("aria-expanded", "true");

    await fireEvent.click(stores);

    expect(stores).toHaveAttribute("aria-expanded", "false");

    await fireEvent.click(fold);

    expect(fold).toHaveAttribute("aria-expanded", "false");
  });

  it("reopens Completed for a repeated link into it", async () => {
    const { fold, stores, view } = await renderLinkedStore();
    await fireEvent.click(stores);
    await fireEvent.click(fold);
    requireElement(view.container, "#store-balor [data-ledger-section]").dispatchEvent(
      new Event(LEDGER_ARRIVAL_EVENT, { bubbles: true }),
    );
    await tick();

    expect(fold).toHaveAttribute("aria-expanded", "true");
    expect(stores).toHaveAttribute("aria-expanded", "true");
  });

  it("names the Almanac variant in the source view’s checkbox label", async () => {
    mockRows(
      {
        ...checklistRow("window", false, [STORE]),
        name: "Animated Clouds Window",
        subtitle: "Oak",
      },
      { ...checklistRow("turnip", false, [STORE]), name: "Turnip" },
    );
    const view = await renderSources("store-balor");

    await expect(
      view.findByRole("button", { name: "Check Animated Clouds Window, Oak" }),
    ).resolves.toBeInTheDocument();
    expect(view.getByRole("button", { name: "Check Turnip" })).toBeInTheDocument();
    expect(view.queryByRole("button", { name: "Check Animated Clouds Window" })).toBeNull();
  });

  it("uses each shelf's sources for its columns", async () => {
    const { completed, fishing, place } = await renderStoreColumns();
    // Every Completed row is a Gathering row, so its head is only a label.
    const gathering = place.getByText("Gathering", { exact: true });

    expect(fishing).toBeVisible();
    expect(fishing.closest("details")).toBeNull();
    expect(gathering.closest("details")).toBe(completed);

    await fireEvent.click(place.getByText("Completed", { exact: true }));

    expect(completed).toHaveAttribute("open");
    expect(gathering).toBeVisible();
  });

  it("omits the place’s own family & a family every row shares from the highlights", async () => {
    const { completed, place } = await renderStoreColumns();

    expect(completed).not.toHaveAttribute("open");
    expect(place.queryByRole("button", { name: "Highlight rows from Gathering" })).toBeNull();
    expect(place.queryByRole("button", { name: "Highlight rows from Stores" })).toBeNull();
  });

  it("toggles a column's highlight", async () => {
    // Fishing picks out one of the two To do rows, so its head can highlight them.
    const { fishing } = await renderStoreColumns();
    await fireEvent.click(fishing);

    expect(fishing).toHaveAttribute("aria-pressed", "true");

    await fireEvent.click(fishing);

    expect(fishing).toHaveAttribute("aria-pressed", "false");
  });
});

const setUpWithTimers = async () => {
  await setUp();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
};

/** Checks off the only fish, which finishes its place & keeps the row focused. */
const finishFishing = async (view: View): Promise<HTMLElement> => {
  const row = await openFishing(view);
  row.focus();
  await fireEvent.click(row);
  await tick();
  return row;
};

const readAcorn = (): Rows => [
  checklistRow("Acorn", userState.state.progress.almanac.has("acorn" as ItemId), [STORE]),
];

/** One finished row, then a backup restore that unfinishes it. */
const renderThenRestore = async () => {
  const backup = userState.exportBackup();
  userState.toggleAlmanacItem("acorn" as ItemId);
  vi.spyOn(sourceChecklist, "buildSourceChecklist").mockImplementation(readAcorn);
  const view = await renderSources("store-balor");
  const row = view.getByRole("button", { name: "Uncheck Acorn" });
  const restored = userState.restoreBackup(backup);
  await tick();
  return { restored, row, view };
};

/** Back reveals a shelf this way to restore the row the reader left. */
const revealRow = async (key: string | undefined): Promise<void> => {
  const mount = new CustomEvent(LEDGER_MOUNT_EVENT, { detail: key });
  requireElement(
    document.body,
    "[data-ledger-section]:has(#fish-ocean), #fish-ocean [data-ledger-section]",
  ).dispatchEvent(mount);
  await tick();
};

const renderClosedOcean = async (...rows: Rows) => {
  mockRows(...rows);
  const view = await renderSources();
  const place = requireElement(view.container, "#fish-ocean");
  const toggle = async () => {
    await fireEvent.click(view.getByRole("button", { name: /^Ocean/u }));
  };
  const toggleNotNow = async () => {
    await fireEvent.click(within(place).getByText("Not now", { exact: true }));
    await tick();
  };
  return { place, toggle, toggleNotNow };
};

describe("while source shelves hold", () => {
  beforeEach(setUpWithTimers);

  it("keeps a finished row and its focus in the same shelf", async () => {
    mockChecklist();
    const view = await renderSources();
    const row = await finishFishing(view);
    await vi.advanceTimersByTimeAsync(ROW_LEAVE_MS);
    await tick();

    expect(view.getByRole("button", { name: "Fishing" })).toBeInTheDocument();
    expect(view.getByRole("button", { name: "Uncheck Anchovy" })).toBe(row);
    expect(row).toHaveFocus();
    expect(within(view.getByRole("region", { name: /Ocean/u })).getByText("1 to do")).toBeVisible();
    expect(view.queryByRole("button", { name: "Refresh shelves" })).toBeNull();
  });

  it("shares a check-off and holds the counts at both places", async () => {
    mockLiveRows(checklistRow("Anchovy", false, [BOTH_WATERS]));
    const view = await renderSources("fish-ocean");
    await fireEvent.click(view.getByRole("button", { name: "River" }));
    const ocean = within(view.getByRole("region", { name: "Ocean" }));
    const river = within(view.getByRole("region", { name: "River" }));
    await fireEvent.click(ocean.getByRole("button", { name: "Check Anchovy" }));

    expect(ocean.getByRole("button", { name: "Uncheck Anchovy" })).toBeInTheDocument();
    expect(river.getByRole("button", { name: "Uncheck Anchovy" })).toBeInTheDocument();
    expect(ocean.getByText("0 of 1 completed")).toBeInTheDocument();
    expect(river.getByText("0 of 1 completed")).toBeInTheDocument();
  });

  it("holds a finished source section in place while the season changes", async () => {
    mockChecklist();
    const view = await renderSources();
    const row = await finishFishing(view);

    expect(completedFold(view).queryByRole("button", { name: "Fishing" })).toBeNull();

    userState.setSeason("winter");
    await tick();

    expect(view.getByRole("button", { name: "Uncheck Anchovy" })).toBe(row);
  });

  it("moves a finished source section to Completed after refreshing the shelves", async () => {
    mockChecklist();
    const view = await renderSources();
    await finishFishing(view);
    userState.setSeason("winter");
    await tick();
    await fireEvent.click(view.getByRole("button", { name: "Refresh shelves" }));
    await tick();
    await fireEvent.click(completedFold(view).getByRole("button", { name: "Completed" }));

    expect(completedFold(view).getByRole("button", { name: "Fishing" })).toBeInTheDocument();
  });

  it("finds a row on a closed Not now shelf and shows its match count", async () => {
    mockRows(checklistRow("Anchovy", false, [WINTER_OCEAN]));
    const view = await renderSources();
    toolbarState.setSearchQuery("Anchovy");
    await tick();
    const summary = view.getByText(/1 match/u);

    expect(summary.closest("details")).not.toHaveAttribute("open");

    await fireEvent.click(summary);

    expect(summary.closest("details")).toHaveAttribute("open");
    expect(view.getByRole("button", { name: "Check Anchovy" })).toBeVisible();
  });

  it("counts matches in finished places without opening the Completed fold", async () => {
    mockRows(checklistRow("Anchovy", true, [BOTH_WATERS]));
    const view = await renderSources();
    toolbarState.setSearchQuery("Anchovy");
    await tick();
    const completed = completedFold(view);

    expect(completed.queryByText("2 matches")).toBeNull();
    expect(completed.getAllByText("1 match")[0]).toBeVisible();
    expect(completed.getByRole("button", { name: "Completed" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });

  it("holds an open ledger after a backup restore with the same clock", async () => {
    const { restored, row, view } = await renderThenRestore();

    expect(restored).toStrictEqual({ ok: true });
    expect(view.getByRole("button", { name: "Check Acorn" })).toBe(row);
    expect(view.getByRole("button", { name: "Refresh shelves" })).toBeInTheDocument();
  });

  it("refreshes a held ledger & keeps focus in it", async () => {
    const { view } = await renderThenRestore();
    const refresh = view.getByRole("button", { name: "Refresh shelves" });
    refresh.focus();
    await fireEvent.click(refresh);

    expect(view.queryByRole("button", { name: "Refresh shelves" })).toBeNull();
    expect(view.getByText("1 to do")).toBeVisible();

    // The button leaves with the notice, so focus stays in the ledger rather than on the body.
    await tick();

    expect(document.activeElement?.closest("[data-ledger-content]")).not.toBeNull();
  });
});

describe("open source ledgers", () => {
  beforeEach(setUpWithTimers);

  it("rebuilds the captured place names when a mounted ledger changes language", async () => {
    await loadNames("fr", NAME_CHUNKS);
    mockRows(checklistRow("Acorn", false, [STORE]));
    const view = await renderSources("store-balor");

    expect(view.getByRole("button", { name: "Balor's Wagon" })).toBeVisible();

    await view.rerender({ anchor: "store-balor", locale: "fr" });

    expect(view.getByRole("button", { name: "Chariot de Balor" })).toBeVisible();
    expect(view.queryByRole("button", { name: "Balor's Wagon" })).toBeNull();
  });

  it("closes the source panel when the discovery chip is pressed again", async () => {
    const hidden: Source = { ...STORE, visibility: { floor: 80, type: "mineFloor" } };
    mockRows(checklistRow("Acorn", false, [STORE, hidden]));
    const view = await renderSources("store-balor");
    const chip = view.getByRole("button", { name: "+1 to discover" });
    await fireEvent.click(chip);

    expect(chip).toHaveAttribute("aria-expanded", "true");
    expect(view.getByTestId("source-card")).toBeVisible();

    await fireEvent.click(chip);

    expect(chip).toHaveAttribute("aria-expanded", "false");
    // The sheet keeps its sources so it can slide shut over them; it's hidden & inert once closed.
    expect(view.getByTestId("source-card").closest("[aria-hidden]")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
  });

  it("updates spoiler masks without replacing the current shelf", async () => {
    mockRows({ ...checklistRow("Anchovy", false, [OCEAN]), spoilered: true });
    const view = await renderSources("fish-ocean");
    const checkbox = view.getByRole("button", { name: "Check spoilered item" });
    userState.toggleShowSpoilers();
    await tick();

    expect(view.getByRole("button", { name: "Check Anchovy" })).toBe(checkbox);
    expect(view.queryByRole("button", { name: "Refresh shelves" })).toBeNull();

    userState.toggleShowSpoilers();
    await tick();

    expect(view.getByRole("button", { name: "Check spoilered item" })).toBe(checkbox);
  });

  it("keeps a covered row's name out of the undo toast when unchecking it", async () => {
    const showUndoToast = vi.spyOn(undoToast, "showUndoToast");
    mockRows({ ...checklistRow("Anchovy", true, [OCEAN]), spoilered: true });
    const view = await renderSources("fish-ocean");
    await fireEvent.click(view.getByRole("button", { name: "Uncheck spoilered item" }));

    // The spread copy keeps the mock's own completion, so only the cover is asserted here.
    expect(showUndoToast).toHaveBeenCalledWith(
      "Anchovy",
      expect.any(Boolean) as unknown,
      expect.objectContaining({ covered: true }),
    );
  });

  it("mounts a place's rows only while the place & its shelf are open", async () => {
    const { place, toggle, toggleNotNow } = await renderClosedOcean(
      checklistRow("Anchovy", false, [WINTER_OCEAN]),
      checklistRow("Bream", true, [WINTER_OCEAN]),
    );

    // A closed place keeps its head but leaves its rows out of the document (#714).
    expect(factsIn(place)).toHaveLength(0);

    await toggle();

    // Anchovy waits on Not now and Bream is done, so both shelves start closed & empty.
    expect(factsIn(place)).toHaveLength(0);

    await toggleNotNow();

    expect(within(place).getByText("Anchovy", { exact: true })).toBeInTheDocument();
    expect(within(place).queryByText("Bream", { exact: true })).not.toBeInTheDocument();

    await toggle();

    expect(factsIn(place)).toHaveLength(0);
  });

  it("unmounts a shelf's rows when the reader closes it, even after a reveal", async () => {
    const { place, toggle, toggleNotNow } = await renderClosedOcean(
      checklistRow("Anchovy", false, [WINTER_OCEAN]),
    );
    await toggle();
    await toggleNotNow();
    const key = requireElement(place, "[data-ledger-key]").dataset.ledgerKey;
    await toggleNotNow();

    expect(factsIn(place)).toHaveLength(0);

    // Closing the shelf after a reveal still unmounts the rows.
    await revealRow(key);

    expect(within(place).getByText("Anchovy", { exact: true })).toBeInTheDocument();

    await toggleNotNow();

    expect(factsIn(place)).toHaveLength(0);
  });

  it("names the season for this place when a row also has a seasonal source elsewhere", async () => {
    mockRows(checklistRow("Anchovy", false, [WINTER_OCEAN, SUMMER_RIVER]));
    const view = await renderSources("fish-ocean");
    const ocean = within(requireElement(view.container, "#fish-ocean"));
    await fireEvent.click(ocean.getByText("Not now", { exact: true }));
    await fireEvent.click(ocean.getByRole("button", { name: "Anchovy" }));

    expect(ocean.getByText("Comes back by waiting, in winter.")).toBeVisible();
  });

  it("celebrates a source the toggle finishes, but not unticking it again", async () => {
    mockChecklist();
    const view = await renderSources();
    await fireEvent.click(await openFishing(view));

    expect(celebration.celebrate).toHaveBeenCalledTimes(1);
    expect(celebration.celebrateCategory).not.toHaveBeenCalled();

    await fireEvent.click(view.getByRole("button", { name: "Uncheck Anchovy" }));

    expect(celebration.celebrate).toHaveBeenCalledTimes(1);
  });

  it("hides the Completed divider while no source is finished", async () => {
    mockChecklist();
    const view = await renderSources();

    expect(view.getByTestId("everything-completed").hidden).toBe(true);
  });
});
