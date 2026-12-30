import { afterEach, describe, expect, it, vi } from "vitest";

import { trapFocus } from "#lib/attachments/trap-focus.js";

let dispose: (() => void) | undefined;

const mount = () => {
  const panel = document.createElement("section");
  panel.innerHTML =
    '<button>First</button><button disabled>Disabled</button><input tabindex="-1"><a href="/">Link</a><select><option>Choice</option></select><div tabindex="0">Last</div>';
  document.body.append(panel);
  const onClose = vi.fn<() => void>();
  dispose = trapFocus(onClose)(panel) ?? undefined;
  return { onClose, panel };
};

const required = (panel: HTMLElement, selector: string): HTMLElement => {
  const element = panel.querySelector<HTMLElement>(selector);
  if (!element) {
    throw new Error(`Missing fixture ${selector}`);
  }
  return element;
};

const escape = () =>
  document.dispatchEvent(
    new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Escape" }),
  );

const tab = (shiftKey = false) => {
  const event = new KeyboardEvent("keydown", {
    bubbles: true,
    cancelable: true,
    key: "Tab",
    shiftKey,
  });
  document.dispatchEvent(event);
  return event;
};

const mountModalDialog = () => {
  const dialog = document.createElement("div");
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");
  dialog.innerHTML = "<button>Inside</button><button>Next</button>";
  document.body.append(dialog);
  return dialog;
};

const mountNestedTrap = (panel: HTMLElement) => {
  const nested = document.createElement("section");
  panel.append(nested);
  const closeNested = vi.fn<() => void>();
  const disposeNested = trapFocus(closeNested)(nested);
  return { closeNested, disposeNested };
};

describe(trapFocus, () => {
  afterEach(() => {
    dispose?.();
  });

  it("wraps across links, selects, and custom tab stops while skipping negative tab stops", () => {
    const { panel } = mount();
    const first = required(panel, "button");
    const last = required(panel, "div");
    first.focus();

    expect(tab(true).defaultPrevented).toBe(true);
    expect(last).toHaveFocus();

    tab();

    expect(first).toHaveFocus();

    required(panel, "select").focus();

    expect(tab().defaultPrevented).toBe(false);
  });

  it("skips hidden and inert controls", () => {
    const { panel } = mount();
    required(panel, "div").hidden = true;
    const select = required(panel, "select");
    select.style.display = "none";
    const link = required(panel, "a");
    link.setAttribute("inert", "");
    required(panel, "button").focus();
    tab(true);

    expect(panel.querySelector("button")).toHaveFocus();
  });

  it("lets only the innermost trap close and resumes the outer trap after cleanup", () => {
    const { onClose, panel } = mount();
    const { closeNested, disposeNested } = mountNestedTrap(panel);
    document.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Escape" }),
    );

    expect(closeNested).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();

    disposeNested?.();
    document.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Escape" }),
    );

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("recovers focus from outside and contains an empty panel", () => {
    const { panel } = mount();

    expect(tab().defaultPrevented).toBe(true);
    expect(panel.querySelector("button")).toHaveFocus();

    panel.replaceChildren();

    expect(tab().defaultPrevented).toBe(true);
  });

  it("leaves Tab to a modal dialog opened over the panel", () => {
    const { panel } = mount();
    const dialog = mountModalDialog();
    try {
      required(dialog, "button").focus();

      expect(tab().defaultPrevented).toBe(false);
      expect(tab(true).defaultPrevented).toBe(false);
      expect(dialog.querySelector("button")).toHaveFocus();
      expect(panel.contains(document.activeElement)).toBe(false);
    } finally {
      dialog.remove();
    }
  });

  it("closes once on Escape and removes its listener on cleanup", () => {
    const { onClose } = mount();
    escape();

    expect(onClose).toHaveBeenCalledTimes(1);

    dispose?.();
    escape();

    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
