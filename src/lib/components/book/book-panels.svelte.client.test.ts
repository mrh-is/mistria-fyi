import { tick } from "svelte";
import { afterEach, describe, expect, it } from "vitest";

import { BookPanels } from "#lib/components/book/book-panels.svelte.js";
import type { BookPanel } from "#lib/components/book/book-panels.svelte.js";

const button = (entry: string): HTMLButtonElement => {
  const element = document.createElement("button");
  element.dataset.panelEntry = entry;
  document.body.append(element);
  return element;
};

const addInertCopy = (entry: string): void => {
  const parent = document.createElement("div");
  parent.inert = true;
  parent.append(button(entry));
  document.body.append(parent);
};

/** Opens a panel from a trigger, closes it, & waits for focus to settle. */
const openAndClose = async (
  panel: BookPanel,
  { restoreFocus = true, trigger }: { restoreFocus?: boolean; trigger: HTMLElement },
): Promise<BookPanels> => {
  const panels = new BookPanels();
  panels.open(panel, trigger);
  panels.close(restoreFocus);
  await tick();
  return panels;
};

const cleanUp = () => {
  document.body.replaceChildren();
};

describe(BookPanels, () => {
  afterEach(cleanUp);

  it("toggles one panel at a time", () => {
    const panels = new BookPanels();
    panels.toggle("settings", undefined);

    expect(panels.active).toBe("settings");

    panels.toggle("clock", undefined);

    expect(panels.active).toBe("clock");

    panels.toggle("clock", undefined);

    expect(panels.active).toBeUndefined();
  });

  it("returns focus to the trigger when it still shows", async () => {
    const trigger = button("settings");
    await openAndClose("settings", { trigger });

    expect(trigger).toHaveFocus();
  });

  // Whether the trigger shows needs layout, which happy-dom lacks; the browser tests in
  // `tests/accessibility/keyboard.spec.ts` resize across the breakpoint with a panel open.
  it("skips an equivalent that's inert", async () => {
    const trigger = button("feedback");
    addInertCopy("feedback");
    const live = button("feedback");
    const panels = new BookPanels();
    panels.open("feedback", trigger);
    trigger.remove();
    panels.close();
    await tick();

    expect(live).toHaveFocus();
  });

  it("keeps Contents' trigger for a panel opened from it", async () => {
    const contents = button("contents feedback settings");
    const row = document.createElement("button");
    document.body.append(row);
    const panels = new BookPanels();
    panels.open("contents", contents);
    panels.open("settings", row);
    row.remove();
    panels.close();
    await tick();

    expect(contents).toHaveFocus();
  });

  it("leaves focus alone when closed without restoring it", async () => {
    const elsewhere = button("clock");
    elsewhere.focus();
    await openAndClose("settings", { restoreFocus: false, trigger: button("settings") });

    expect(elsewhere).toHaveFocus();
  });

  it("leaves focus alone when another panel opens", async () => {
    const trigger = button("settings");
    const elsewhere = button("clock");
    elsewhere.focus();
    const panels = new BookPanels();
    panels.open("settings", trigger);
    panels.close();
    panels.open("clock", elsewhere);
    await tick();

    expect(elsewhere).toHaveFocus();
  });
});
