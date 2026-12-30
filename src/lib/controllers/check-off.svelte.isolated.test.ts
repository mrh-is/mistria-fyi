import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { celebrateProgress } from "#lib/controllers/celebration.js";
import type { captureUndoFocus } from "#lib/effects/undo-toast.js";
import { showUndoToast } from "#lib/effects/undo-toast.js";
import type { userState } from "#lib/stores/user-state.svelte.js";
import type { VisibilityCondition } from "#lib/types/visibility.js";
import { ROW_LEAVE_MS } from "#lib/utils/row-timing.js";

import { createCheckOff, createRowCheckOff } from "./check-off.svelte.js";

vi.mock(import("#lib/controllers/celebration.js"), () => ({
  celebrateProgress: vi.fn<typeof celebrateProgress>((_category, action) =>
    action(),
  ) as typeof celebrateProgress,
}));
vi.mock(import("#lib/stores/user-state.svelte.js"), () => ({
  userState: {
    progressionState: {},
    recordInferred: (record: () => void) => {
      record();
    },
    state: { progress: {} },
  } as unknown as typeof userState,
}));
vi.mock(import("#lib/effects/undo-toast.js"), () => ({
  captureUndoFocus: vi.fn<typeof captureUndoFocus>(),
  showUndoToast: vi.fn<typeof showUndoToast>(),
}));
// A condition is visible once it's in `revealed`; no condition is always visible.
const revealed = new Set<unknown>();
vi.mock(import("#lib/engine/visibility/conditions.js"), () => ({
  isConditionVisible: (condition: unknown) => condition === undefined || revealed.has(condition),
}));
vi.mock(import("#lib/engine/visibility/condition-mutations.js"), () => ({
  planConditionMutations: () => [],
}));

const hidden = { type: "hasUpperFloor" } as unknown as VisibilityCondition;

const setup = (options: { animateLeaving?: boolean } = {}) => {
  const done = new Set<string>();
  const hold = vi.fn<() => void>();
  const toggle = vi.fn<(id: string) => void>((id) => {
    if (!done.delete(id)) {
      done.add(id);
    }
  });
  const checkOff = createCheckOff<string, string>({
    ...options,
    category: "museum",
    grouping: { hold },
    isCompleted: (id) => done.has(id),
    toggle,
  });
  return { checkOff, done, hold, toggle };
};

const row = { id: "a", name: "Apple", sectionKey: "s", visibility: undefined };
const spoilered = { ...row, visibility: hidden };

const expectSpoilerGuardBeforeCheckOff = () => {
  const { checkOff, toggle } = setup();
  checkOff.onToggle(spoilered, false);

  expect(toggle).not.toHaveBeenCalled();
  expect(checkOff.guard.open).toBe(true);
  expect(checkOff.guard.condition).toBe(hidden);
  expect(checkOff.guard.subject).toStrictEqual({ name: "Apple" });

  return { checkOff, toggle };
};

describe(createCheckOff, () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    revealed.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("holds the section, toggles, toasts with undo, and marks the row leaving", () => {
    const { checkOff, hold, toggle } = setup();
    checkOff.onToggle(row, false);

    expect(hold).toHaveBeenCalledWith("s");
    expect(toggle).toHaveBeenCalledWith("a");
    expect(showUndoToast).toHaveBeenCalledWith(
      "Apple",
      true,
      expect.objectContaining({ covered: false, onUndo: expect.any(Function) as unknown }),
    );
    expect(checkOff.isLeaving("a")).toBe(true);

    vi.advanceTimersByTime(ROW_LEAVE_MS);

    expect(checkOff.isLeaving("a")).toBe(false);
  });

  it("passes every section check to the celebration", () => {
    const { checkOff } = setup();
    const checks = [() => false, () => true];
    checkOff.onToggle({ ...row, sectionChecks: checks }, false);

    expect(celebrateProgress).toHaveBeenCalledWith("museum", expect.any(Function), checks);
  });

  it("undoes a completed row without leaving state or a second toast", () => {
    const { checkOff, done, toggle } = setup();
    checkOff.onToggle(row, false);
    vi.mocked(showUndoToast).mock.calls[0][2].onUndo();

    expect(toggle).toHaveBeenCalledTimes(2);
    expect(done.has("a")).toBe(false);
    expect(showUndoToast).toHaveBeenCalledTimes(1);
  });

  it("does not mark a row leaving when the toggle unchecks it", () => {
    const { checkOff, done } = setup();
    done.add("a");
    checkOff.onToggle(row, false);

    expect(showUndoToast).toHaveBeenCalledWith(
      "Apple",
      false,
      expect.objectContaining({ covered: false, onUndo: expect.any(Function) as unknown }),
    );
    expect(checkOff.isLeaving("a")).toBe(false);
  });

  it("never marks a row leaving when the page turns the animation off", () => {
    const { checkOff } = setup({ animateLeaving: false });
    checkOff.onToggle(row, false);

    expect(checkOff.isLeaving("a")).toBe(false);
  });
});

describe("check-off spoiler guard & row display", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    revealed.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("holds a spoilered check-off behind the guard until it proceeds", () => {
    const { checkOff, toggle } = expectSpoilerGuardBeforeCheckOff();

    checkOff.guard.proceed();

    expect(toggle).toHaveBeenCalledWith("a");
    expect(showUndoToast).toHaveBeenCalledTimes(1);
  });

  it("runs the check-off after the player records the prerequisites", () => {
    const { checkOff, toggle } = setup();
    checkOff.onToggle(spoilered, false);
    checkOff.guard.proceedAndRecordPrerequisites();

    expect(toggle).toHaveBeenCalledWith("a");
    expect(checkOff.isLeaving("a")).toBe(true);
  });

  it("leaves progress, toast, and leaving state alone when the guard is cancelled", () => {
    const { checkOff, hold, toggle } = setup();
    checkOff.onToggle(spoilered, false);
    checkOff.guard.cancel();

    expect(checkOff.guard.open).toBe(false);
    expect(toggle).not.toHaveBeenCalled();
    expect(hold).not.toHaveBeenCalled();
    expect(showUndoToast).not.toHaveBeenCalled();
    expect(checkOff.isLeaving("a")).toBe(false);
  });

  it("keeps the name out of the dialog while the row is covered", () => {
    const { checkOff } = setup();
    checkOff.onToggle(spoilered, true);

    expect(checkOff.guard.subject).toBeUndefined();
  });

  it("skips the guard when a spoilered row is already complete", () => {
    const { checkOff, done, toggle } = setup();
    done.add("a");
    checkOff.onToggle(spoilered, false);

    expect(checkOff.guard.open).toBe(false);
    expect(toggle).toHaveBeenCalledWith("a");
  });

  it("skips the guard once the condition is revealed", () => {
    revealed.add(hidden);
    const { checkOff, toggle } = setup();
    checkOff.onToggle(spoilered, false);

    expect(checkOff.guard.open).toBe(false);
    expect(toggle).toHaveBeenCalledWith("a");
  });

  it("uses a guard the page passes in", () => {
    const { checkOff: first } = setup();
    const shared = first.guard;
    const checkOff = createCheckOff<string, string>({
      category: "mines",
      grouping: { hold: vi.fn<(key: string) => void>() },
      guard: shared,
      isCompleted: () => false,
      toggle: vi.fn<(id: string) => void>(),
    });

    expect(checkOff.guard).toBe(shared);
  });

  it("derives a row's display from completion, spoilers, and leaving", () => {
    const { checkOff, done } = setup();

    expect(checkOff.rowDisplay("a", undefined)).toStrictEqual({
      dimmed: false,
      mode: "incomplete",
    });
    expect(checkOff.rowDisplay("a", hidden)).toStrictEqual({ mode: "spoilered" });

    checkOff.onToggle(row, false);

    expect(done.has("a")).toBe(true);
    expect(checkOff.rowDisplay("a", undefined)).toStrictEqual({ leaving: true, mode: "completed" });
  });
});

const runGuardedQuestCheckOff = (completed: boolean) => {
  const checkOff = createRowCheckOff<string>();
  const order: string[] = [];
  const result = { undo: vi.fn<() => void>() };
  const finish = vi.fn<() => boolean>(() => {
    order.push("finish");
    return completed;
  });

  checkOff.run({
    category: "quests",
    covered: true,
    finish,
    hold: () => {
      order.push("hold");
      return [];
    },
    id: "quest",
    name: "Quest",
    needsGuard: true,
    toggle: () => {
      order.push("toggle");
      return result;
    },
    visibility: hidden,
  });

  return { checkOff, finish, order, result };
};

const expectQuestStillGuarded = (
  checkOff: ReturnType<typeof runGuardedQuestCheckOff>["checkOff"],
  order: string[],
) => {
  expect(checkOff.guard.open).toBe(true);
  expect(order).toStrictEqual([]);
  expect(checkOff.isLeaving("quest")).toBe(false);
};

const expectQuestRowSettled = (checkOff: ReturnType<typeof createRowCheckOff<string>>) => {
  vi.advanceTimersByTime(ROW_LEAVE_MS);

  expect(checkOff.isLeaving("quest")).toBe(false);
};

describe(createRowCheckOff, () => {
  it.each([false, true])("waits for confirmation and uses the finish result (%s)", (completed) => {
    vi.useFakeTimers();
    try {
      const { checkOff, finish, order, result } = runGuardedQuestCheckOff(completed);
      expectQuestStillGuarded(checkOff, order);

      checkOff.guard.proceed();

      expect(order).toStrictEqual(["hold", "toggle", "finish"]);
      expect(finish).toHaveBeenCalledExactlyOnceWith(result);
      expect(checkOff.isLeaving("quest")).toBe(completed);

      expectQuestRowSettled(checkOff);
    } finally {
      vi.useRealTimers();
    }
  });
});
