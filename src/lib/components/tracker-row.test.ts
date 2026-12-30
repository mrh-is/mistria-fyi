import { beforeEach, describe, expect, it, vi } from "vitest";

import TrackerRow from "#lib/components/tracker-row.svelte";
import { itemSprite } from "#lib/sprites/sprite-url.js";
import { userState } from "#lib/stores/user-state.svelte.js";
import { renderToFragmentWithFeedback } from "#lib/test-utils/render-to-fragment-with-feedback.js";

describe("<TrackerRow> spoilers & names", () => {
  beforeEach(() => {
    userState.resetAll();
  });

  const reportProps = {
    fact: "almanacRecipes/cherry_cobbler",
    reportCategory: "recipe" as const,
    reportEntityId: "cherry_cobbler",
  };

  it("renders a spoiler overlay for a spoilered row", () => {
    const { container, queries } = renderToFragmentWithFeedback(TrackerRow, {
      props: {
        display: { mode: "spoilered" },
        ...reportProps,
        name: "Cherry Cobbler",
        onToggle: vi.fn<() => void>(),
        sprite: itemSprite("cherry_cobbler"),
      },
    });
    const cover = queries.getByRole("button", { name: "Reveal spoiler" });

    expect(cover.querySelector("[aria-hidden='true']")?.textContent).toContain("Cherry Cobbler");
    expect(queries.getByRole("button", { name: "Check spoilered item" })).not.toBeNull();
    expect(container.querySelector<HTMLElement>("[data-sprite-slot]")?.dataset.spriteSlot).toBe(
      "spoilered",
    );
    expect(container.querySelector("image")?.getAttribute("crossorigin")).toBe("anonymous");
  });

  it("reveals the name for a completed row, unlike a spoilered one", () => {
    const { container, queries } = renderToFragmentWithFeedback(TrackerRow, {
      props: {
        display: { mode: "completed" },
        ...reportProps,
        name: "Cherry Cobbler",
        onToggle: vi.fn<() => void>(),
        sprite: itemSprite("cherry_cobbler"),
      },
    });

    expect(queries.getByText("Cherry Cobbler")).not.toBeNull();
    expect(queries.queryByRole("button", { name: "Reveal spoiler" })).toBeNull();
    expect(container.querySelector<HTMLElement>("[data-sprite-slot]")?.dataset.spriteSlot).toBe(
      "complete",
    );
  });

  it("shows the entity name for a visible row", () => {
    const { container, queries } = renderToFragmentWithFeedback(TrackerRow, {
      props: {
        display: { mode: "incomplete" },
        ...reportProps,
        name: "Cherry Cobbler",
        onToggle: vi.fn<() => void>(),
        sprite: itemSprite("cherry_cobbler"),
      },
    });

    expect(queries.getByText("Cherry Cobbler")).not.toBeNull();
    expect(queries.getByRole("button", { name: "Check Cherry Cobbler" })).not.toBeNull();
    expect(container.querySelector<HTMLElement>("[data-sprite-slot]")?.dataset.spriteSlot).toBe(
      "ready",
    );
  });
});

describe("<TrackerRow> art & completion", () => {
  beforeEach(() => {
    userState.resetAll();
  });

  const reportProps = {
    fact: "almanacRecipes/cherry_cobbler",
    reportCategory: "recipe" as const,
    reportEntityId: "cherry_cobbler",
  };

  it("draws the category placeholder for a row the game has no art for", () => {
    const { container } = renderToFragmentWithFeedback(TrackerRow, {
      props: {
        category: "quests",
        display: { mode: "completed" },
        fact: "questStates/a_new_friend",
        name: "A New Friend",
        onToggle: vi.fn<() => void>(),
        reportCategory: "quest",
        reportEntityId: "a_new_friend",
        spritePlaceholder: true,
      },
    });

    const slot = container.querySelector<HTMLElement>("[data-sprite-slot]");

    expect(slot?.dataset.spriteSlot).toBe("complete");
    expect(slot?.dataset.spritePlaceholder).toBe("quests");
    expect(container.querySelector("[data-sprite-slot] svg")).not.toBeNull();
    expect(slot?.querySelector("image")).toBeNull();
    // Nothing to preview in color.
    expect(container.querySelector(".sprite-preview-button")).toBeNull();
  });

  it("leaves the slot out when a row has neither a sprite nor a placeholder", () => {
    const { container } = renderToFragmentWithFeedback(TrackerRow, {
      props: {
        category: "quests",
        display: { mode: "incomplete" },
        ...reportProps,
        name: "Cherry Cobbler",
        onToggle: vi.fn<() => void>(),
      },
    });

    expect(container.querySelector("[data-sprite-slot]")).toBeNull();
  });

  it("marks a completed row for uncheck", () => {
    const { queries } = renderToFragmentWithFeedback(TrackerRow, {
      props: {
        display: { mode: "completed" },
        ...reportProps,
        name: "Cherry Cobbler",
        onToggle: vi.fn<() => void>(),
      },
    });

    expect(queries.getByText("Cherry Cobbler")).not.toBeNull();
    expect(queries.getByRole("button", { name: "Uncheck Cherry Cobbler" })).not.toBeNull();
  });
});

describe("<TrackerRow> source papers", () => {
  beforeEach(() => {
    userState.resetAll();
  });

  const reportProps = {
    fact: "almanacRecipes/cherry_cobbler",
    reportCategory: "recipe" as const,
    reportEntityId: "cherry_cobbler",
  };

  const renderSourcedCherryCobbler = () => {
    const { container, queries } = renderToFragmentWithFeedback(TrackerRow, {
      props: {
        display: { mode: "incomplete" },
        ...reportProps,
        name: "Cherry Cobbler",
        onToggle: vi.fn<() => void>(),
        sources: [{ type: "default" }],
      },
    });
    return { container, queries };
  };

  it("renders a closed source disclosure with persistent source paper", () => {
    const { container, queries } = renderSourcedCherryCobbler();

    const control = queries.getByRole("button", { name: "Cherry Cobbler sources" });

    expect(control.getAttribute("aria-controls")).toMatch(/^sources-cherry-cobbler-/u);

    expect(container.querySelector<HTMLElement>("[data-tracker-row]")?.dataset.sourceState).toBe(
      "closed",
    );

    expect(container.querySelector("[data-source-paper]")).not.toBeNull();
  });

  it("renders the tracker paper cutout & exact diagonal geometry", () => {
    const { container } = renderSourcedCherryCobbler();

    const paper = container.querySelector("[data-tracker-paper]");

    expect(paper?.querySelector(".tracker-paper__surface--cutout")).not.toBeNull();

    const diagonal = paper?.querySelector("[data-tracker-paper-diagonal] path");

    expect(diagonal?.getAttribute("d")).toBe("M 26.5 0.5 L 0.5 26.5");

    expect(diagonal?.getAttribute("stroke-width")).toBe("1");

    expect(diagonal?.getAttribute("vector-effect")).toBe("non-scaling-stroke");

    expect(diagonal?.getAttribute("shape-rendering")).toBe("geometricPrecision");
  });

  it("renders no source paper or diagonal when there are no sources", () => {
    const { container } = renderToFragmentWithFeedback(TrackerRow, {
      props: {
        display: { mode: "incomplete" },
        ...reportProps,
        name: "Cherry Cobbler",
        onToggle: vi.fn<() => void>(),
      },
    });

    expect(container.querySelector<HTMLElement>("[data-tracker-row]")?.dataset.sourceState).toBe(
      "none",
    );
    expect(container.querySelector("[data-tracker-paper]")).not.toBeNull();
    expect(container.querySelector("[data-tracker-paper-diagonal]")).toBeNull();
    expect(container.querySelector("[data-source-paper]")).toBeNull();
  });
});
