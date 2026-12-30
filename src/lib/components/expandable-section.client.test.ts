import { fireEvent, render, waitFor, within } from "@testing-library/svelte";
import { tick } from "svelte";
import { describe, expect, it } from "vitest";

import ExpandableSectionHarness from "#lib/components/expandable-section.test-harness.svelte";
import { FeedbackContext } from "#lib/feedback/context.svelte.js";
import { hasText } from "#lib/utils/has-text.js";

const requireText = (value: null | string | undefined, message: string): string => {
  if (!hasText(value)) {
    throw new Error(message);
  }
  return value;
};

describe("<ExpandableSection> trigger & progress", () => {
  it("connects the disclosure trigger to its controlled content", async () => {
    const feedbackContext = new FeedbackContext();
    const view = render(ExpandableSectionHarness, {
      feedbackContext,
      name: "Spells",
    });

    const trigger = view.getByRole("button", { name: "Spells" });
    const contentId = requireText(
      trigger.getAttribute("aria-controls"),
      "Expected disclosure trigger to control section content",
    );

    expect(contentId).toMatch(/^expandable-.+-spells$/u);

    await tick();

    expect(trigger).toHaveAttribute("aria-expanded", "false");

    await fireEvent.click(trigger);

    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(document.querySelector(`#${CSS.escape(contentId)}`)).toBeInTheDocument();
  });

  it("formats progress using the caller’s locale", () => {
    const view = render(ExpandableSectionHarness, {
      count: 1234,
      feedbackContext: new FeedbackContext(),
      locale: "fr",
      name: "Crops",
      total: 5678,
    });

    expect(view.getByRole("button")).toHaveAttribute(
      "aria-label",
      "Crops, 1 234 of 5 678 completed",
    );
  });

  it("assigns unique controlled-content IDs to repeated section names", () => {
    const feedbackContext = new FeedbackContext();
    const first = render(ExpandableSectionHarness, { feedbackContext, name: "Spells" });
    const second = render(ExpandableSectionHarness, { feedbackContext, name: "Spells" });
    const firstTrigger = first.container.querySelector("button");
    const secondTrigger = second.container.querySelector("button");

    expect(firstTrigger?.getAttribute("aria-controls")).not.toBe(
      secondTrigger?.getAttribute("aria-controls"),
    );
  });

  it("renders its trigger on the shared section trigger surface", () => {
    const view = render(ExpandableSectionHarness, {
      feedbackContext: new FeedbackContext(),
      name: "Spells",
    });

    expect(view.getByRole("button", { name: "Spells" })).toHaveAttribute("data-section-trigger");
  });

  it("renders a spaced count and a bounded decorative progress rule", () => {
    const view = render(ExpandableSectionHarness, {
      count: 7,
      feedbackContext: new FeedbackContext(),
      name: "Crops",
      total: 4,
    });

    expect(view.getByText("4 / 4").closest("[aria-hidden]")).toHaveAttribute("aria-hidden", "true");
    expect(view.getByRole("button", { name: "Crops, 4 of 4 completed" })).toBeInTheDocument();
    expect(view.getByTestId("section-progress")).toHaveAttribute("aria-hidden", "true");
    expect(view.getByTestId("section-progress-fill")).toHaveStyle("width: 100%");
  });

  it("exposes explicit nesting depth without opening the section", () => {
    const view = render(ExpandableSectionHarness, {
      count: 0,
      depth: 2,
      feedbackContext: new FeedbackContext(),
      name: "Rings",
      total: 0,
    });

    expect(view.container.querySelector("[data-tracker-section]")).toHaveAttribute(
      "data-section-depth",
      "2",
    );
    expect(view.container.querySelector("[data-tracker-section]")).toHaveStyle(
      "--section-depth: 2",
    );
    expect(view.queryByText("Test content")).not.toBeInTheDocument();
  });
});

describe("<ExpandableSection> open & empty sections", () => {
  it("preserves default-open, forced-open, and empty-section behavior", () => {
    const defaultOpen = render(ExpandableSectionHarness, {
      defaultOpen: true,
      feedbackContext: new FeedbackContext(),
      name: "Known",
    });
    const forcedOpen = render(ExpandableSectionHarness, {
      feedbackContext: new FeedbackContext(),
      forceOpen: true,
      name: "Filtered",
    });
    const empty = render(ExpandableSectionHarness, {
      count: 0,
      feedbackContext: new FeedbackContext(),
      name: "Empty",
      total: 0,
    });

    expect(defaultOpen.getByRole("button", { name: "Known" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(forcedOpen.getByRole("button", { name: "Filtered" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    // A section with nothing to count sits on no shelf, so it leaves the page.
    expect(empty.queryByRole("button", { name: /^Empty/u })).toBeNull();
  });
});

describe("<ExpandableSection> reporting & heading semantics", () => {
  it("registers when reportCategory is provided", async () => {
    const feedbackContext = new FeedbackContext();
    const view = render(ExpandableSectionHarness, {
      feedbackContext,
      name: "Spells",
      reportCategory: "mines",
      reportEntityId: "spells",
    });

    await waitFor(() => {
      expect(feedbackContext.registrations.size).toBe(1);
    });

    expect([...feedbackContext.registrations.values()][0]).toMatchObject({
      category: "mines",
      displayName: "Spells",
      entityId: "spells",
    });

    view.unmount();

    expect(feedbackContext.registrations.size).toBe(0);
  });

  it("does not register when reportCategory is absent", async () => {
    const feedbackContext = new FeedbackContext();
    render(ExpandableSectionHarness, {
      feedbackContext,
      name: "Spells",
    });

    await tick();

    expect(feedbackContext.registrations.size).toBe(0);
  });

  it("wraps the disclosure button in the heading instead of nesting a heading inside it", () => {
    const feedbackContext = new FeedbackContext();
    const view = render(ExpandableSectionHarness, { feedbackContext, name: "Spells" });

    const heading = view.getByRole("heading", { level: 2 });

    expect(heading).toHaveTextContent("Spells");
    expect(within(heading).getByRole("button", { name: "Spells" })).toBeInTheDocument();
    expect(view.getByRole("button", { name: "Spells" }).querySelector("h2, h3")).toBeNull();
  });
});
