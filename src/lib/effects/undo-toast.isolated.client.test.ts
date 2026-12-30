import type { toast as sonnerToast } from "svelte-sonner";
import { afterEach, describe, expect, it, vi } from "vitest";

import { captureUndoFocus, clearUndoToasts, showUndoToast } from "#lib/effects/undo-toast.js";

interface UndoToastOptions {
  cancel: { label: string; onClick: () => void };
}

const toast = vi.hoisted(() =>
  vi.fn<(message: string, options: UndoToastOptions) => string>(() => "toast-1"),
);

vi.mock(import("svelte-sonner"), () => ({
  toast: Object.assign(toast, {
    dismiss: vi.fn<() => void>(),
    getActiveToasts: () => [],
  }) as unknown as typeof sonnerToast,
}));

/** A place holding one ledger row for `fact`, as Everything prints one fact under several places. */
const place = (id: string, fact: string): HTMLElement => {
  const section = document.createElement("section");
  section.id = id;
  section.innerHTML = `<div data-ledger-fact="${fact}"><button class="tracker-checkbox">Check</button></div>`;
  document.body.append(section);
  return section;
};

const checkbox = (section: HTMLElement): HTMLElement => {
  const element = section.querySelector<HTMLElement>(".tracker-checkbox");
  if (!element) {
    throw new Error(`No checkbox in ${section.id}`);
  }
  return element;
};

/** Press the toast's Undo while it has focus, as a keyboard reader would. */
const pressUndo = async (): Promise<void> => {
  const options = toast.mock.calls.at(-1)?.[1];
  if (!options) {
    throw new Error("No toast was shown");
  }
  const action = document.createElement("button");
  action.dataset.sonnerToast = "";
  document.body.append(action);
  action.focus();
  options.cancel.onClick();
  action.remove();
  await vi.waitFor(() => {
    expect(document.activeElement).not.toBe(document.body);
  });
};

describe("focus after Undo", () => {
  afterEach(() => {
    clearUndoToasts();
    toast.mockClear();
    document.body.replaceChildren();
  });

  it("prefers the row's copy in its own place when the original row is gone", async () => {
    // Jsdom doesn't lay anything out, so treat every connected element as visible.
    vi.spyOn(HTMLElement.prototype, "checkVisibility").mockImplementation(function isConnected(
      this: HTMLElement,
    ) {
      return this.isConnected;
    });
    const balor = place("store-balor", "acorn");
    const inn = place("store-inn", "acorn");
    checkbox(inn).focus();
    const focus = captureUndoFocus();
    showUndoToast("Acorn", true, {
      focus,
      onUndo: () => {
        // Undo rebuilds the row, replacing the focused checkbox with a new one in the same place.
        const replaced = place("replacement", "acorn");
        inn.replaceChildren(...replaced.childNodes);
        replaced.remove();
      },
    });

    await pressUndo();

    expect(document.activeElement).toBe(checkbox(inn));
    expect(inn.contains(document.activeElement)).toBe(true);
    expect(balor.contains(document.activeElement)).toBe(false);
  });
});
