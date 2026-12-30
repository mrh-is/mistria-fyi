import type { AfterNavigate, afterNavigate as onAfterNavigate, onNavigate } from "$app/navigation";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/svelte";
import { tick } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import ToolbarFooterHarness from "#lib/components/toolbar-footer.test-harness.svelte";
import { trackingReminders } from "#lib/controllers/tracking-reminders.svelte.js";
import type { PageMetadataInput } from "#lib/data/page-metadata.js";
import { SOURCE_FILTERS } from "#lib/data/source-filters.js";
import { FeedbackContext } from "#lib/feedback/context.svelte.js";
import { toolbarState } from "#lib/stores/toolbar-state.svelte.js";
import { userState } from "#lib/stores/user-state.svelte.js";
import { pageStub } from "#lib/test-utils/page-stub.svelte.js";

const navigation = vi.hoisted(() => ({
  afterNavigate: vi.fn<typeof onAfterNavigate>(),
  onNavigate: vi.fn<typeof onNavigate>(),
}));
vi.mock(import("$app/navigation"), () => navigation);

vi.mock(import("$app/state"), () => import("#lib/test-utils/page-stub.svelte.js"));

// Both the toolbar & the thumb tabs listen, so a navigation reaches every registered callback.
const afterNavigate = (): void => {
  for (const [onNavigated] of navigation.afterNavigate.mock.calls) {
    onNavigated({ shallow: false, type: "link" } as AfterNavigate);
  }
};

// The shell makes the page inert while a panel is open or the picker runs.
const overlayState = () =>
  screen.getByTestId("page-content").closest("[inert]") ? "active" : "inactive";

const renderToolbar = (toolbar?: PageMetadataInput["toolbar"]) => {
  const resolvedToolbar = toolbar ?? { clock: true, filter: true, search: true };
  const feedbackContext = new FeedbackContext();
  const view = render(ToolbarFooterHarness, {
    feedbackContext,
    metadata: { description: "Test page.", title: "Test", toolbar: resolvedToolbar },
  });
  return { ...view, feedbackContext };
};

const toolbarNav = () => {
  // By label, not role: a picking toolbar is `hidden`, and the thumb tabs are a navigation too.
  const nav = document.querySelector('nav[aria-label="Field guide tools"]');
  if (!(nav instanceof HTMLElement)) {
    throw new TypeError("no toolbar navigation");
  }
  return nav;
};

const contentsPanel = () => {
  const panel = document.querySelector("#contents-panel");
  if (!(panel instanceof HTMLElement)) {
    throw new TypeError("no Contents panel");
  }
  return panel;
};

const focusAndClick = async (element: HTMLElement) => {
  element.focus();
  await fireEvent.click(element);
};

const toolNames = () =>
  [...toolbarNav().querySelectorAll("button, input")].map(
    (control) => control.getAttribute("aria-label") ?? control.id,
  );

const addReportable = (feedbackContext: FeedbackContext) => {
  const target = document.createElement("div");
  document.body.append(target);
  const entity = { category: "recipe", displayName: "Tomato Soup", page: "/recipes" } as const;
  feedbackContext.reportableAttachment(entity)(target);
  return target;
};

const messageField = () => screen.getByRole("textbox", { name: "Message" });

const dismissDraft = async (feedbackButton: HTMLElement, draft: string) => {
  await fireEvent.click(feedbackButton);
  await fireEvent.input(messageField(), { target: { value: draft } });
  await fireEvent.click(screen.getByRole("button", { name: "Close Send feedback" }));
};

const openFilters = async () => {
  renderToolbar();
  await fireEvent.click(visibilityButton());
  return within(await screen.findByRole("dialog", { name: "Filters" }));
};

const narrowSources = () => {
  const [first, second] = SOURCE_FILTERS;
  toolbarState.registerSourceFilters("test", [first, second]);
  toolbarState.toggleSourceFilter(first);
};

const settingsButton = () => screen.getByRole("button", { name: "Quick settings" });

const visibilityButton = () =>
  screen.getByRole("button", { name: /^(?:Visibility filters|Filter, \d+ sources? off)$/u });

const clockButton = () => screen.getByRole("button", { name: /^Season & weather/u });

const setUp = () => {
  pageStub.reset();
  navigation.afterNavigate.mockClear();
  vi.stubGlobal("turnstile", {
    remove: vi.fn<() => void>(),
    render: vi.fn<() => string>(() => "test-widget"),
    reset: vi.fn<() => void>(),
  });
};

const cleanUp = async () => {
  cleanup();
  vi.unstubAllGlobals();
  toolbarState.closeSearch();
  toolbarState.unregisterSourceFilters("test");
  toolbarState.unregisterSourceFilters("almanac");
  toolbarState.showUnobtainable = false;
  userState.resetAll();
  trackingReminders.clearClockHint();
  // Flush pending Svelte microtasks after unmount and state reset.
  await tick();
};

describe("toolbarFooter panels", () => {
  beforeEach(setUp);

  afterEach(cleanUp);

  it.each([
    { focused: ["textbox", "Search items"], trigger: ["textbox", "Search items"] },
    { focused: ["button", "Close Quick settings"], trigger: ["button", "Quick settings"] },
  ] as const)(
    "keeps $trigger.1 focused when it replaces feedback",
    async ({ focused, trigger }) => {
      renderToolbar();
      const feedback = screen.getByRole("button", { name: "Send feedback" });
      await focusAndClick(feedback);
      await waitFor(() => {
        expect(screen.getByRole("dialog", { name: "Send feedback" })).toHaveFocus();
      });
      await focusAndClick(screen.getByRole(trigger[0], { name: trigger[1] }));
      await waitFor(() => {
        expect(screen.queryByRole("dialog", { name: "Send feedback" })).toBeNull();
      });

      expect(screen.getByRole(focused[0], { name: focused[1] })).toHaveFocus();
    },
  );

  it("opens & closes a panel from the rail's Settings", async () => {
    renderToolbar();
    await fireEvent.click(settingsButton());

    expect(settingsButton()).toHaveAttribute("aria-expanded", "true");

    await screen.findByRole("dialog", { name: "Quick settings" });
    await fireEvent.click(settingsButton());

    expect(settingsButton()).toHaveAttribute("aria-expanded", "false");
  });

  it("keeps the rail's tools live but the tabs inert behind an open panel", async () => {
    renderToolbar();
    await fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));
    await screen.findByRole("dialog", { name: "Send feedback" });
    const tabs = document.querySelector('nav[aria-label="Thumb index"]');

    expect(tabs).toHaveAttribute("inert");
    expect(settingsButton().closest("[inert]")).toBeNull();
  });

  it("lists the thumb tabs in the Contents panel", async () => {
    renderToolbar();
    await fireEvent.click(screen.getByRole("button", { name: "Contents" }));
    await screen.findByRole("heading", { name: "Contents" });

    expect(within(contentsPanel()).getAllByRole("link")).toHaveLength(12);
  });

  it("replaces an open panel with the next one", async () => {
    renderToolbar();
    await fireEvent.click(settingsButton());
    await screen.findByRole("dialog", { name: "Quick settings" });
    await fireEvent.click(visibilityButton());

    await expect(screen.findByRole("dialog", { name: "Filters" })).resolves.toBeInTheDocument();
    expect(settingsButton()).toHaveAttribute("aria-expanded", "false");
    expect(visibilityButton()).toHaveAttribute("aria-expanded", "true");

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Quick settings" })).toBeNull();
    });
  });

  it("holds the page behind an open panel until its button closes it", async () => {
    renderToolbar();
    await fireEvent.click(visibilityButton());
    await screen.findByRole("dialog", { name: "Filters" });

    expect(overlayState()).toBe("active");

    await fireEvent.click(visibilityButton());
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    expect(visibilityButton()).toHaveAttribute("aria-expanded", "false");
    expect(overlayState()).toBe("inactive");
  });
});

describe("toolbarFooter panel dismissal", () => {
  beforeEach(setUp);

  afterEach(cleanUp);

  it("closes an open panel on Escape and returns focus to the opener", async () => {
    renderToolbar();

    settingsButton().focus();
    await fireEvent.click(settingsButton());
    const dialog = await screen.findByRole("dialog", { name: "Quick settings" });
    await waitFor(() => {
      expect(dialog.contains(document.activeElement)).toBe(true);
    });

    await fireEvent.keyDown(document, { key: "Escape" });

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    await waitFor(() => {
      expect(settingsButton()).toHaveFocus();
    });
  });

  it("dismisses a nested spoiler dialog without closing the settings panel", async () => {
    renderToolbar();
    await fireEvent.click(settingsButton());
    await fireEvent.click(screen.getByRole("switch", { name: "Show spoilers?" }));
    const confirmation = await screen.findByRole("dialog", { name: "Show spoilers?" });
    const cancel = within(confirmation).getByRole("button", { name: "Never mind" });
    cancel.focus();
    await fireEvent.keyDown(cancel, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Show spoilers?" })).toBeNull();
    });

    expect(screen.getByRole("dialog", { name: "Quick settings" })).toBeInTheDocument();
    expect(settingsButton()).toHaveAttribute("aria-expanded", "true");
  });

  it("closes the panel from the backdrop", async () => {
    renderToolbar();

    await fireEvent.click(visibilityButton());
    await screen.findByRole("dialog", { name: "Filters" });

    await fireEvent.click(screen.getByLabelText("Close panel"));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });

  it("closes the panel from its own close button", async () => {
    renderToolbar();

    await fireEvent.click(visibilityButton());
    const dialog = await screen.findByRole("dialog", { name: "Filters" });

    await fireEvent.click(within(dialog).getByRole("button", { name: "Close Filters" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });

  it("closes an open panel when the route changes", async () => {
    renderToolbar();

    await fireEvent.click(settingsButton());
    await screen.findByRole("dialog", { name: "Quick settings" });

    pageStub.navigate("/en/museum");
    afterNavigate();

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    expect(settingsButton()).toHaveAttribute("aria-expanded", "false");
  });

  it("preserves a feedback draft on dismiss but remounts it on navigation", async () => {
    renderToolbar();
    const feedbackButton = screen.getByRole("button", { name: "Send feedback" });
    await dismissDraft(feedbackButton, "Draft feedback");
    await fireEvent.click(feedbackButton);

    expect(messageField()).toHaveValue("Draft feedback");

    pageStub.navigate("/en/museum");
    afterNavigate();
    await fireEvent.click(feedbackButton);

    expect(messageField()).toHaveValue("");
  });
});

describe("toolbarFooter lifecycle", () => {
  beforeEach(setUp);

  afterEach(cleanUp);

  it("cancels pending search updates when the toolbar unmounts", async () => {
    vi.useFakeTimers();
    try {
      const view = renderToolbar();
      await fireEvent.input(screen.getByRole("textbox", { name: "Search items" }), {
        target: { value: "stale query" },
      });
      view.unmount();
      await vi.advanceTimersByTimeAsync(250);

      expect(toolbarState.searchQuery).toBe("");
    } finally {
      vi.useRealTimers();
    }
  });

  it("marks the overlay active and hides the toolbar while the feedback picker runs", async () => {
    const { feedbackContext } = renderToolbar();
    const nav = screen.getByRole("navigation", { name: "Field guide tools" });

    expect(overlayState()).toBe("inactive");

    feedbackContext.startPicking(() => {});

    await waitFor(() => {
      expect(overlayState()).toBe("active");
    });

    expect(nav).not.toBeVisible();

    feedbackContext.cancel();
    await waitFor(() => {
      expect(overlayState()).toBe("inactive");
    });
  });

  it("renders nothing while hidden", () => {
    renderToolbar("hidden");

    expect(screen.queryByRole("navigation", { name: "Field guide tools" })).toBeNull();
    expect(screen.queryByRole("textbox", { name: "Search items" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Quick settings" })).toBeNull();
  });
});

describe("toolbarFooter search", () => {
  beforeEach(setUp);

  afterEach(cleanUp);

  it("offers search only when the page's toolbar config enables it", () => {
    renderToolbar({ search: false });

    expect(screen.queryByRole("textbox", { name: "Search items" })).toBeNull();

    cleanup();

    renderToolbar({ search: true });

    expect(screen.getByRole("textbox", { name: "Search items" })).toBeInTheDocument();
  });

  it("keeps the field on the page, opens a search on focus, and debounces the query", async () => {
    renderToolbar();
    const input = screen.getByRole("textbox", { name: "Search items" });

    input.focus();

    expect(toolbarState.searchOpen).toBe(true);

    await fireEvent.input(input, { target: { value: "tomato" } });

    expect(toolbarState.searchQuery).toBe("");

    await waitFor(() => {
      expect(toolbarState.searchQuery).toBe("tomato");
    });

    expect(screen.getByRole("button", { name: "Clear search" })).toBeInTheDocument();
  });

  it("clears the query and keeps the field", async () => {
    renderToolbar();
    toolbarState.setSearchQuery("bread");

    await fireEvent.click(await screen.findByRole("button", { name: "Clear search" }));

    expect(toolbarState.searchQuery).toBe("");
    expect(screen.getByRole("textbox", { name: "Search items" })).toHaveValue("");

    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Clear search" })).toBeNull();
    });
  });

  it("clears the search with Escape and leaves the field", async () => {
    renderToolbar();
    const input = screen.getByRole("textbox", { name: "Search items" });
    input.focus();
    toolbarState.setSearchQuery("bread");

    await fireEvent.keyDown(input, { key: "Escape" });

    expect(toolbarState.searchQuery).toBe("");
    expect(toolbarState.searchOpen).toBe(false);
    expect(input).not.toHaveFocus();
  });

  it("closes any open panel when the search field takes focus", async () => {
    renderToolbar();
    await fireEvent.click(settingsButton());
    await screen.findByRole("dialog", { name: "Quick settings" });

    screen.getByRole("textbox", { name: "Search items" }).focus();

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });
});

describe("toolbarFooter filters", () => {
  beforeEach(setUp);

  afterEach(cleanUp);

  it("includes unobtainable rows in filter status and reset", async () => {
    toolbarState.registerSourceFilters("almanac", []);
    const dialog = await openFilters();
    await fireEvent.click(dialog.getByRole("switch", { name: "Unobtainable" }));

    expect(toolbarState.showUnobtainable).toBe(true);
    expect(screen.getByRole("status")).toHaveTextContent("Filters applied");

    await fireEvent.click(dialog.getByRole("button", { name: "Reset" }));

    expect(toolbarState.showUnobtainable).toBe(false);
    expect(visibilityButton()).not.toHaveClass("floating-tool--filtered");
  });

  it("offers no reset while nothing is filtered", async () => {
    toolbarState.registerSourceFilters("test", [SOURCE_FILTERS[0], SOURCE_FILTERS[1]]);
    const dialog = await openFilters();

    expect(dialog.queryByRole("button", { name: "Reset" })).toBeNull();
    expect(visibilityButton()).not.toHaveClass("floating-tool--filtered");
  });

  it("clears a narrowed source filter from the reset action", async () => {
    const dialog = await openFilters();
    narrowSources();
    await fireEvent.click(await dialog.findByRole("button", { name: "Reset" }));

    expect(toolbarState.isSourceFilterNarrowing).toBe(false);

    await waitFor(() => {
      expect(dialog.queryByRole("button", { name: "Reset" })).toBeNull();
    });

    expect(screen.getByRole("status")).toHaveTextContent("All filters cleared");
  });

  it("highlights the filter trigger while filters are active and the panel is closed", async () => {
    narrowSources();
    renderToolbar();

    await waitFor(() => {
      expect(visibilityButton()).toHaveClass("floating-tool--filtered");
      expect(visibilityButton()).toHaveAccessibleName("Filter, 1 source off");
      expect(visibilityButton().querySelector(".filter-tool__dot")).toBeInTheDocument();
    });
    toolbarState.resetSourceFilters();
    await waitFor(() => {
      expect(visibilityButton()).toHaveAccessibleName("Visibility filters");
      expect(visibilityButton().querySelector(".filter-tool__dot")).toBeNull();
    });
  });
});

describe("toolbarFooter clock", () => {
  beforeEach(setUp);

  afterEach(cleanUp);

  it("puts search, filter, & clock in that order, with today’s season & weather inside the clock", () => {
    renderToolbar({ clock: true, filter: true, search: true });

    expect(toolNames().slice(-3)).toStrictEqual([
      "tracker-search",
      "Visibility filters",
      "Season & weather: Spring, Sun",
    ]);
    expect(clockButton().querySelector("[data-clock-tab]")).toBeInTheDocument();
  });

  it("opens the season & weather panel from the clock", async () => {
    renderToolbar({ clock: true });

    await fireEvent.click(clockButton());

    const dialog = await screen.findByRole("dialog", { name: "Season & weather" });

    expect(within(dialog).getByRole("radiogroup", { name: "Season" })).toBeInTheDocument();
  });

  it("shows a dot & a hint label until the clock opens", async () => {
    renderToolbar({ clock: true });

    expect(clockButton().querySelector("[data-clock-dot]")).toBeNull();

    await trackingReminders.chooseHandTracking();
    await tick();

    expect(clockButton().querySelector("[data-clock-dot]")).toBeInTheDocument();
    expect(clockButton()).toHaveAccessibleName(/This sorts your lists/u);

    await fireEvent.click(clockButton());

    expect(clockButton().querySelector("[data-clock-dot]")).toBeNull();
    expect(clockButton()).not.toHaveAccessibleName(/This sorts your lists/u);
  });

  it("leaves the clock & filter to each page's config", () => {
    renderToolbar({ search: true });

    expect(screen.queryByRole("button", { name: /^Season & weather/u })).toBeNull();
    expect(screen.queryByRole("button", { name: "Visibility filters" })).toBeNull();
  });
});

describe("toolbarFooter picker state", () => {
  beforeEach(setUp);

  afterEach(cleanUp);

  it("hides the toolbar & marks the page overlay-active while the panel's picker runs", async () => {
    const { feedbackContext } = renderToolbar();
    const target = addReportable(feedbackContext);

    await fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));
    await fireEvent.click(await screen.findByRole("button", { name: "Point at something" }));

    // `FeedbackPanel` starts picking; the toolbar and the shell's `inert` are other components
    // reading the same context.
    await waitFor(() => {
      expect(toolbarNav()).toHaveAttribute("hidden");
      expect(overlayState()).toBe("active");
    });

    await fireEvent.click(screen.getByRole("button", { name: "Cancel item picker" }));
    await waitFor(() => {
      expect(toolbarNav()).not.toHaveAttribute("hidden");
    });

    expect(feedbackContext.isPicking).toBe(false);

    target.remove();
  });
});
