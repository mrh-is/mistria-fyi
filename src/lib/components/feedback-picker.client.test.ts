import { fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";

import FeedbackPicker from "#lib/components/feedback-picker.svelte";
import { FeedbackContext } from "#lib/feedback/context.svelte.js";
import type { ReportTarget } from "#lib/feedback/types.js";

const metadata: ReportTarget = {
  category: "recipe",
  displayName: "Tomato Soup",
  entityId: "tomato_soup",
  page: "/recipes",
};

const registerVisibleElement = (context: FeedbackContext): HTMLElement => {
  const element = document.createElement("div");
  element.getBoundingClientRect = () =>
    ({
      bottom: 144,
      height: 44,
      left: 12,
      right: 312,
      top: 100,
      width: 300,
      x: 12,
      y: 100,
    }) as DOMRect;
  document.body.append(element);
  context.reportableAttachment(metadata)(element);
  return element;
};

const findPickerHighlight = async () => {
  const context = new FeedbackContext();
  const element = registerVisibleElement(context);
  context.startPicking(vi.fn<() => void>());
  const view = render(FeedbackPicker, { active: true, feedbackContext: context });

  const target = await screen.findByRole("button", {
    name: "Report feedback about Tomato Soup",
  });
  return { element, target, view };
};

const renderPickerWithClickListeners = () => {
  const context = new FeedbackContext();
  const element = registerVisibleElement(context);
  const underlyingClick = vi.fn<() => void>();
  const onSelect = vi.fn<() => void>();
  element.addEventListener("click", underlyingClick);
  context.startPicking(onSelect);
  render(FeedbackPicker, { active: true, feedbackContext: context });
  return { context, element, onSelect, underlyingClick };
};

const openPickerForKeyboardNavigation = async () => {
  const context = new FeedbackContext();
  const element = registerVisibleElement(context);
  context.startPicking(vi.fn<() => void>());
  render(FeedbackPicker, { active: true, feedbackContext: context });

  const cancel = await screen.findByRole("button", { name: "Cancel item picker" });
  return { cancel, element };
};

describe("<FeedbackPicker>", () => {
  beforeEach(() => {
    vi.spyOn(globalThis, "requestAnimationFrame").mockReturnValue(1);
    vi.spyOn(globalThis, "cancelAnimationFrame").mockReturnValue(undefined);
  });

  it("does not measure reportable items while the picker is closed", async () => {
    const context = new FeedbackContext();
    const element = registerVisibleElement(context);
    const measure = vi.spyOn(element, "getBoundingClientRect");
    render(FeedbackPicker, { active: false, feedbackContext: context });

    await fireEvent.scroll(globalThis.window);
    await fireEvent.resize(globalThis.window);

    expect(measure).not.toHaveBeenCalled();

    element.remove();
  });

  it("renders a highlight for each visible reportable element", async () => {
    const { element, target, view } = await findPickerHighlight();

    expect(target.style.left).toBe("12px");
    expect(target.style.top).toBe("100px");
    expect(target.style.width).toBe("300px");
    expect(target.style.height).toBe("44px");

    view.unmount();
    element.remove();
  });

  it("selects the highlighted element without activating the underlying control", async () => {
    const { context, element, onSelect, underlyingClick } = renderPickerWithClickListeners();

    await fireEvent.click(
      await screen.findByRole("button", { name: "Report feedback about Tomato Soup" }),
    );

    expect(onSelect).toHaveBeenCalledWith(metadata);
    expect(underlyingClick).not.toHaveBeenCalled();
    expect(context.isPicking).toBe(false);

    element.remove();
  });

  it("cancels with Escape", async () => {
    const context = new FeedbackContext();
    const onSelect = vi.fn<() => void>();
    context.startPicking(onSelect);
    render(FeedbackPicker, { active: true, feedbackContext: context });

    await fireEvent.keyDown(document, { key: "Escape" });

    expect(context.isPicking).toBe(false);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("cycles focus between cancel and reportable elements", async () => {
    const { cancel, element } = await openPickerForKeyboardNavigation();
    await waitFor(() => {
      expect(cancel).toHaveFocus();
    });
    await fireEvent.keyDown(document, { key: "Tab" });

    expect(screen.getByRole("button", { name: "Report feedback about Tomato Soup" })).toHaveFocus();

    await fireEvent.keyDown(document, { key: "Tab" });

    expect(cancel).toHaveFocus();

    element.remove();
  });

  it("does not highlight clipped or zero-sized elements", () => {
    const context = new FeedbackContext();
    const element = document.createElement("div");
    element.getBoundingClientRect = () =>
      ({ bottom: -1, height: 0, left: 0, right: 0, top: -1, width: 0, x: 0, y: -1 }) as DOMRect;
    document.body.append(element);
    context.reportableAttachment(metadata)(element);
    context.startPicking(vi.fn<() => void>());
    render(FeedbackPicker, { active: true, feedbackContext: context });

    expect(screen.queryByRole("button", { name: "Report feedback about Tomato Soup" })).toBeNull();

    element.remove();
  });
});
