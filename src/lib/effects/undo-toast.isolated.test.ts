import type { toast as sonnerToast } from "svelte-sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { trackerData } from "#lib/data/index.js";
import { getName } from "#lib/data/names.js";
import {
  clearUndoToasts,
  questToastMessage,
  showMeterUndo,
  showQuestToast,
  showUndoToast,
} from "#lib/effects/undo-toast.js";
import { requireFixture } from "#lib/test-utils/require-fixture.js";
import { recordKeys } from "#lib/utils/record.js";

interface UndoToastOptions {
  cancel: { label: string; onClick: () => void };
  duration: number;
  onAutoClose: () => void;
}

const dismiss = vi.hoisted(() => vi.fn<typeof sonnerToast.dismiss>());
/** Toasts other than undos that the page is showing, such as an error. */
const otherToasts = vi.hoisted((): { id: string }[] => []);
const toast = vi.hoisted(() => {
  let nextId = 0;
  return vi.fn<(_message: string, _options: UndoToastOptions) => string>((_message, _options) => {
    nextId += 1;
    return `toast-${nextId}`;
  });
});

/** The message & options of the newest toast. */
const lastToast = (): [message: string, options: UndoToastOptions] => {
  const call = toast.mock.calls.at(-1);
  if (call === undefined) {
    throw new Error("No toast was shown");
  }
  return call;
};

vi.mock(import("svelte-sonner"), () => ({
  toast: Object.assign(toast, {
    dismiss,
    // The undo toasts this module showed & hasn't dismissed, plus the page's other toasts.
    getActiveToasts: () => [
      ...toast.mock.results
        .map((result) => ({ id: result.value as string }))
        .filter(({ id }) => !dismiss.mock.calls.some(([dismissed]) => dismissed === id)),
      ...otherToasts,
    ],
  }) as unknown as typeof sonnerToast,
}));

const changeMiningLevel = (at: number, change: { after: number; before: number }) => {
  vi.spyOn(Date, "now").mockReturnValue(at);
  const undo = vi.fn<(level: number) => void>();
  showMeterUndo({ ...change, id: "skillLevels/mining", locale: "en", name: "Mining", undo });
  return undo;
};

describe(showMeterUndo, () => {
  beforeEach(() => {
    clearUndoToasts();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    clearUndoToasts();
  });

  it("combines rapid changes to one meter", () => {
    changeMiningLevel(0, { after: 52, before: 51 });
    const undo = changeMiningLevel(1000, { after: 56, before: 52 });

    expect(lastToast()[0]).toBe("Mining: 51 → 56");

    lastToast()[1].cancel.onClick();

    expect(undo).toHaveBeenCalledExactlyOnceWith(51);
  });

  it("starts a new undo after the window", () => {
    changeMiningLevel(0, { after: 52, before: 51 });
    changeMiningLevel(2501, { after: 53, before: 52 });

    expect(lastToast()[0]).toBe("Mining: 52 → 53");
  });
});

describe(showUndoToast, () => {
  beforeEach(() => {
    clearUndoToasts();
    otherToasts.length = 0;
    toast.mockClear();
    dismiss.mockClear();
  });

  it("keeps the undo action available for an extended timeout", () => {
    const onUndo = vi.fn<() => void>();

    showUndoToast("Copper Sword", true, { onUndo });

    const [message, options] = lastToast();

    expect(message).toBe("Checked off “Copper Sword”");
    expect(options.cancel.label).toBe("Undo");
    expect(options.duration).toBe(30_000);

    options.cancel.onClick();

    expect(onUndo).toHaveBeenCalledTimes(1);
  });

  it("keeps a covered row's name out of its toast", () => {
    showUndoToast("Copper Sword", false, { covered: true, onUndo: vi.fn<() => void>() });

    expect(lastToast()[0]).toBe("Unchecked a spoilered item");

    showUndoToast("Copper Sword", true, { covered: true, onUndo: vi.fn<() => void>() });

    expect(lastToast()[0]).toBe("Checked off a spoilered item");
  });

  it("stacks undo toasts for different items", () => {
    showUndoToast("Copper Sword", true, { onUndo: vi.fn<() => void>() });
    showUndoToast("Chub", true, { onUndo: vi.fn<() => void>() });

    expect(toast).toHaveBeenCalledTimes(2);
    expect(dismiss).not.toHaveBeenCalled();
  });

  it("replaces an item's own toast, since an older undo would flip it the wrong way", () => {
    showUndoToast("Copper Sword", true, { onUndo: vi.fn<() => void>() });
    const firstId = toast.mock.results.at(-1)?.value as string;
    showUndoToast("Chub", true, { onUndo: vi.fn<() => void>() });

    showUndoToast("Copper Sword", false, { onUndo: vi.fn<() => void>() });

    expect(dismiss).toHaveBeenCalledExactlyOnceWith(firstId);
    expect(dismiss.mock.invocationCallOrder[0]).toBeLessThan(
      requireFixture(toast.mock.invocationCallOrder[2], "Missing replacement toast"),
    );
  });

  it("keeps at most three undo toasts, dropping the oldest", () => {
    showUndoToast("Copper Sword", true, { onUndo: vi.fn<() => void>() });
    const oldestId = toast.mock.results.at(-1)?.value as string;
    showUndoToast("Chub", true, { onUndo: vi.fn<() => void>() });
    showUndoToast("Carp", true, { onUndo: vi.fn<() => void>() });

    showUndoToast("Perch", true, { onUndo: vi.fn<() => void>() });

    expect(dismiss).toHaveBeenCalledExactlyOnceWith(oldestId);
  });

  it("leaves the slots other toasts hold, so undos never hide an error", () => {
    otherToasts.push({ id: "save-error" }, { id: "starter-items" });
    showUndoToast("Copper Sword", true, { onUndo: vi.fn<() => void>() });
    const firstId = toast.mock.results.at(-1)?.value as string;

    showUndoToast("Chub", true, { onUndo: vi.fn<() => void>() });

    expect(dismiss).toHaveBeenCalledExactlyOnceWith(firstId);
  });

  it("frees an item's slot once its toast closes", () => {
    showUndoToast("Copper Sword", true, { onUndo: vi.fn<() => void>() });
    lastToast()[1].onAutoClose();

    showUndoToast("Copper Sword", false, { onUndo: vi.fn<() => void>() });

    expect(dismiss).not.toHaveBeenCalled();
  });
});

describe(questToastMessage, () => {
  const [firstRecipe, secondRecipe] = recordKeys(trackerData.recipes);

  it("describes each state a quest toggle lands on", () => {
    expect(questToastMessage("Fishing", "obtained", { locale: "en", newlyAdded: [] })).toBe(
      "Started “Fishing”",
    );
    expect(questToastMessage("Fishing", "completed", { locale: "en", newlyAdded: [] })).toBe(
      "Checked off “Fishing”",
    );
    expect(questToastMessage("Fishing", "none", { locale: "en", newlyAdded: [] })).toBe(
      "Reset “Fishing”",
    );
  });

  it("keeps a covered quest's name & rewards out of its toast", () => {
    expect(
      questToastMessage("Fishing", "obtained", { covered: true, locale: "en", newlyAdded: [] }),
    ).toBe("Started a spoilered quest");
    expect(
      questToastMessage("Fishing", "completed", {
        covered: true,
        locale: "en",
        newlyAdded: [firstRecipe],
      }),
    ).toBe("Checked off a spoilered quest");
    expect(
      questToastMessage("Fishing", "none", { covered: true, locale: "en", newlyAdded: [] }),
    ).toBe("Reset a spoilered quest");
  });

  it("names a single unlocked recipe", () => {
    expect(
      questToastMessage("Fishing", "completed", { locale: "en", newlyAdded: [firstRecipe] }),
    ).toBe(`Checked off “Fishing” and unlocked “${getName("recipes", firstRecipe, "en")}”`);
  });

  it("counts several unlocked recipes", () => {
    expect(
      questToastMessage("Fishing", "completed", {
        locale: "en",
        newlyAdded: [firstRecipe, secondRecipe],
      }),
    ).toBe("Checked off “Fishing” and unlocked 2 recipes");
    expect(
      questToastMessage("Fishing", "completed", {
        locale: "ru",
        newlyAdded: [firstRecipe, secondRecipe, firstRecipe],
      }),
    ).toBe("Отмечено: «Fishing», открыто 3 рецепта");
  });
});

describe(showQuestToast, () => {
  beforeEach(() => {
    clearUndoToasts();
    otherToasts.length = 0;
    otherToasts.length = 0;
    toast.mockClear();
    dismiss.mockClear();
  });

  it("uses the undo toast's timeout and undo action", () => {
    const onUndo = vi.fn<() => void>();

    showQuestToast("Fishing", "completed", { locale: "en", newlyAdded: [], onUndo });

    const [message, options] = lastToast();

    expect(message).toBe("Checked off “Fishing”");
    expect(options.cancel.label).toBe("Undo");
    expect(options.duration).toBe(30_000);

    options.cancel.onClick();

    expect(onUndo).toHaveBeenCalledTimes(1);
  });

  it("stacks with check-off toasts and replaces its own quest's toast", () => {
    showUndoToast("Copper Sword", true, { onUndo: vi.fn<() => void>() });
    showQuestToast("Fishing", "obtained", {
      locale: "en",
      newlyAdded: [],
      onUndo: vi.fn<() => void>(),
    });
    const questId = toast.mock.results.at(-1)?.value as string;

    expect(dismiss).not.toHaveBeenCalled();

    showQuestToast("Fishing", "completed", {
      locale: "en",
      newlyAdded: [],
      onUndo: vi.fn<() => void>(),
    });

    expect(dismiss).toHaveBeenCalledExactlyOnceWith(questId);
  });
});
