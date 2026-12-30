import { fireEvent, render, screen } from "@testing-library/svelte";
import { tick } from "svelte";
import { describe, expect, it, vi } from "vitest";

import SectionGroupsHarness from "#lib/components/section-groups.test-harness.svelte";
import type { SectionGrouping } from "#lib/controllers/section-grouping.svelte.js";
import { FeedbackContext } from "#lib/feedback/context.svelte.js";
import { ROW_LEAVE_MS } from "#lib/utils/row-timing.js";

interface Section {
  count: number;
  hidden?: boolean;
  id: string;
  total: number;
  waiting?: boolean;
}

describe("<SectionGroups> shelves & focus", () => {
  it("sorts sections onto their shelves", async () => {
    renderGroups([
      { count: 1, id: "Artifacts", total: 3 },
      { count: 2, id: "Bugs", total: 2 },
      { count: 0, id: "Crops", total: 0 },
      { count: 3, id: "Dishes", total: 3 },
      { count: 0, id: "Fish", total: 4 },
    ]);
    await tick();

    // A section with nothing to count sits on no shelf.
    expect(headingOrder()).toStrictEqual([
      "To do",
      "Artifacts",
      "Fish",
      "Completed",
      "Bugs",
      "Dishes",
      "Crops",
    ]);
  });

  it("omits the Completed heading while every section is unfinished", async () => {
    renderGroups([
      { count: 1, id: "Artifacts", total: 3 },
      { count: 0, id: "Bugs", total: 2 },
    ]);
    await tick();

    expect(headingOrder()).toStrictEqual(["To do", "Artifacts", "Bugs"]);
  });

  it("starts Not now & Completed closed, and reopens them on request", async () => {
    renderGroups([
      { count: 0, id: "Artifacts", total: 2 },
      { count: 0, id: "Bugs", total: 2, waiting: true },
      { count: 2, id: "Crops", total: 2 },
    ]);
    await tick();

    expect(headingOrder()).toStrictEqual([
      "To do",
      "Artifacts",
      "Not now",
      "Bugs",
      "Completed",
      "Crops",
    ]);
    expect(screen.queryByRole("button", { name: /^Bugs,/u })).toBeNull();

    await fireEvent.click(screen.getByRole("button", { expanded: false, name: "Not now" }));

    expect(screen.getByRole("button", { name: /^Bugs,/u })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Crops,/u })).toBeNull();
  });

  it("moves focus to a visible trigger when a section leaves for a closed fold", async () => {
    const { view } = renderGroups([
      { count: 1, id: "Artifacts", total: 2 },
      { count: 0, id: "Bugs", total: 2 },
    ]);
    await tick();
    const trigger = screen.getByRole("button", { name: /^Artifacts,/u });
    trigger.focus();

    await view.rerender({
      sections: [
        { count: 2, id: "Artifacts", total: 2 },
        { count: 0, id: "Bugs", total: 2 },
      ],
    });
    await tick();
    await tick();

    expect(document.activeElement).toBe(screen.getByRole("button", { name: /^Bugs,/u }));
  });

  it("leaves a lone finished section ungrouped", async () => {
    renderGroups([{ count: 2, id: "Spells", total: 2 }]);
    await tick();

    expect(headingOrder()).toStrictEqual(["Spells"]);
  });

  it("drops a held section from the completed group once it stops rendering", async () => {
    vi.useFakeTimers();
    const { grouping, view } = renderGroups([
      { count: 0, id: "Artifacts", total: 2 },
      { count: 2, id: "Bugs", total: 2 },
      { count: 1, id: "Crops", total: 2 },
    ]);
    await tick();

    expect(headingOrder()).toStrictEqual(["To do", "Artifacts", "Crops", "Completed", "Bugs"]);

    grouping.hold("Bugs");
    await view.rerender({
      sections: [
        { count: 0, id: "Artifacts", total: 2 },
        { count: 2, hidden: true, id: "Bugs", total: 2 },
        { count: 1, id: "Crops", total: 2 },
      ],
    });
    await tick();

    expect(headingOrder()).toStrictEqual(["To do", "Artifacts", "Crops"]);
  });

  it("regroups a section as soon as its counts change outside a toggle", async () => {
    const { view } = renderGroups([
      { count: 1, id: "Artifacts", total: 3 },
      { count: 2, id: "Bugs", total: 2 },
    ]);
    await tick();

    await view.rerender({
      sections: [
        { count: 3, id: "Artifacts", total: 3 },
        { count: 2, id: "Bugs", total: 3 },
      ],
    });
    await tick();

    expect(headingOrder()).toStrictEqual(["To do", "Bugs", "Completed", "Artifacts"]);
  });
});

const holdFinishedArtifacts = async () => {
  vi.useFakeTimers();
  const { grouping, view } = renderGroups([
    { count: 1, id: "Artifacts", total: 2 },
    { count: 0, id: "Bugs", total: 2 },
  ]);
  await tick();
  await fireEvent.click(screen.getByRole("button", { name: /^Artifacts,/u }));
  const row = screen.getByRole("button", { name: "Row in Artifacts" });
  row.focus();

  grouping.hold("Artifacts");
  await view.rerender({
    sections: [
      { count: 2, id: "Artifacts", total: 2 },
      { count: 0, id: "Bugs", total: 2 },
    ],
  });
  return row;
};

const beginArtifactCompletionHold = async () => {
  vi.useFakeTimers();
  const { grouping, view } = renderGroups([
    { count: 1, id: "Artifacts", total: 2 },
    { count: 0, id: "Bugs", total: 2 },
  ]);
  await tick();

  grouping.hold("Artifacts");
  await view.rerender({
    sections: [
      { count: 2, id: "Artifacts", total: 2 },
      { count: 0, id: "Bugs", total: 2 },
    ],
  });
  return grouping;
};

describe("<SectionGroups> toggle timing", () => {
  it("moves a section finished by a toggle only after the row-leaving window", async () => {
    const row = await holdFinishedArtifacts();
    await vi.advanceTimersByTimeAsync(ROW_LEAVE_MS - 1);

    expect(headingOrder()).toStrictEqual(["To do", "Artifacts", "Bugs"]);

    await vi.advanceTimersByTimeAsync(1);

    expect(headingOrder()).toStrictEqual(["To do", "Bugs", "Completed", "Artifacts"]);

    await fireEvent.click(screen.getByRole("button", { expanded: false, name: "Completed" }));

    expect(screen.getByRole("button", { name: /^Artifacts,/u })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(screen.getByRole("button", { name: "Row in Artifacts" })).toBe(row);
  });

  it("keeps a section reopened by a toggle among the completed until the window passes", async () => {
    vi.useFakeTimers();
    const { grouping, view } = renderGroups([
      { count: 0, id: "Artifacts", total: 2 },
      { count: 2, id: "Bugs", total: 2 },
    ]);
    await tick();

    grouping.hold("Bugs");
    await view.rerender({
      sections: [
        { count: 0, id: "Artifacts", total: 2 },
        { count: 1, id: "Bugs", total: 2 },
      ],
    });
    await vi.advanceTimersByTimeAsync(ROW_LEAVE_MS - 1);

    expect(headingOrder()).toStrictEqual(["To do", "Artifacts", "Completed", "Bugs"]);

    await vi.advanceTimersByTimeAsync(1);

    expect(headingOrder()).toStrictEqual(["To do", "Artifacts", "Bugs"]);
  });

  it("restarts the window when a held section is toggled again", async () => {
    const grouping = await beginArtifactCompletionHold();
    await vi.advanceTimersByTimeAsync(ROW_LEAVE_MS - 1);
    grouping.hold("Artifacts");
    await vi.advanceTimersByTimeAsync(ROW_LEAVE_MS - 1);

    expect(headingOrder()).toStrictEqual(["To do", "Artifacts", "Bugs"]);

    await vi.advanceTimersByTimeAsync(1);

    expect(headingOrder()).toStrictEqual(["To do", "Bugs", "Completed", "Artifacts"]);
  });

  it("clears pending hold timers when it unmounts", async () => {
    vi.useFakeTimers();
    const { grouping, view } = renderGroups([{ count: 1, id: "Artifacts", total: 2 }]);
    await tick();

    grouping.hold("Artifacts");

    expect(vi.getTimerCount()).toBe(1);

    view.unmount();

    expect(vi.getTimerCount()).toBe(0);
  });
});

const headingOrder = (): string[] =>
  // Sections in a closed fold stay mounted, so `hidden` includes them.
  screen
    .getAllByRole("heading", { hidden: true, level: 2 })
    .map((heading) => heading.textContent.trim().replace(/\d.*$/u, "").trim());

const renderGroups = (
  sections: Section[],
): {
  grouping: SectionGrouping<string>;
  view: ReturnType<typeof render<typeof SectionGroupsHarness>>;
} => {
  let grouping: SectionGrouping<string> | undefined;
  const view = render(SectionGroupsHarness, {
    feedbackContext: new FeedbackContext(),
    onGrouping: (created: SectionGrouping<string>) => {
      grouping = created;
    },
    sections,
  });
  if (!grouping) {
    throw new Error("Expected the harness to create its grouping");
  }
  return { grouping, view };
};
