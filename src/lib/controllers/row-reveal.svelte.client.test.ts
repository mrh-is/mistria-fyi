import { setTimeout as delay } from "node:timers/promises";

import { flushSync } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { INITIAL_ROW_BUDGET, createRowReveal } from "./row-reveal.svelte.js";
import type { RowReveal } from "./row-reveal.svelte.js";

const rowCount = (reveal: RowReveal | undefined) => reveal?.count ?? 0;

let queuedFrames: FrameRequestCallback[];

/** Runs the animation frames queued so far, once each. */
const runQueuedFrames = (): void => {
  const frames = queuedFrames;
  queuedFrames = [];
  for (const onFrame of frames) {
    onFrame(0);
  }
};

/** Lets the current task finish, which refills the shared rows-at-once budget. */
const nextTask = async (): Promise<void> => {
  await delay(0);
};

/** Two reveal steps per frame: the deadline check sees 0, then 5, then 10 ms. */
const stepsPerFrame = (): void => {
  let now = -5;
  vi.spyOn(performance, "now").mockImplementation(() => (now += 5));
};

const mountGrowingList = () => {
  let grown = $state(0);
  return $effect.root(() => {
    const first = createRowReveal(() => 300);
    createRowReveal(() => grown);
    // A revealed row that mounts or grows another list, as a nested list in a row would.
    $effect(() => {
      if (first.count > INITIAL_ROW_BUDGET) {
        grown = 300;
      }
    });
  });
};

const expectMeasuredReservation = (
  total: number,
  rowHeight: number,
  reveal: RowReveal | undefined,
) => {
  runQueuedFrames();
  flushSync();
  const measuredCount = rowCount(reveal);

  expect(reveal?.reservedHeight).toBe((total - measuredCount) * rowHeight);
};

describe("createRowReveal height measurements", () => {
  const cleanups: (() => void)[] = [];

  beforeEach(() => {
    queuedFrames = [];
    vi.stubGlobal("requestAnimationFrame", (onFrame: FrameRequestCallback) => {
      queuedFrames.push(onFrame);
      return queuedFrames.length;
    });
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
  });

  afterEach(async () => {
    for (const cleanup of cleanups.splice(0)) {
      cleanup();
    }
    await nextTask();
  });

  const mountRowsWithHeightEstimate = () => {
    stepsPerFrame();
    const total = 300;
    const rowHeight = 10;
    let reveal: RowReveal | undefined;
    // The rendered height a ResizeObserver last reported, which lags rows added within a frame.
    const renderedHeight = INITIAL_ROW_BUDGET * rowHeight;
    cleanups.push(
      $effect.root(() => {
        const created = createRowReveal(() => total);
        reveal = created;
        $effect(() => {
          created.measure(renderedHeight);
        });
      }),
    );
    flushSync();
    return { reveal, rowHeight, total };
  };

  it("keeps its row-height estimate while a frame reveals more rows", () => {
    const { reveal, rowHeight, total } = mountRowsWithHeightEstimate();

    expect(reveal?.count).toBe(INITIAL_ROW_BUDGET);

    expectMeasuredReservation(total, rowHeight, reveal);

    runQueuedFrames();
    flushSync();

    const count = rowCount(reveal);

    expect(count).toBeGreaterThan(INITIAL_ROW_BUDGET);
    expect(reveal?.reservedHeight).toBe((total - count) * rowHeight);
  });

  const mountRowsForDeferredMeasurement = () => {
    stepsPerFrame();
    const total = 300;
    let reveal: RowReveal | undefined;
    cleanups.push(
      $effect.root(() => {
        reveal = createRowReveal(() => total);
      }),
    );
    flushSync();

    expect(reveal?.count).toBe(INITIAL_ROW_BUDGET);

    return { reveal, total };
  };

  it("defers reservation changes until after the resize notification & keeps the measured count", () => {
    const { reveal, total } = mountRowsForDeferredMeasurement();

    const before = reveal?.reservedHeight;

    // ResizeObserver measures these rows before the next reveal frame adds more.
    reveal?.measure(INITIAL_ROW_BUDGET * 17);
    flushSync();

    expect(reveal?.reservedHeight).toBe(before);

    runQueuedFrames();
    flushSync();
    const count = rowCount(reveal);

    expect(count).toBeGreaterThan(INITIAL_ROW_BUDGET);
    expect(reveal?.reservedHeight).toBe((total - count) * 17);
  });

  const mountRowsWithOnePendingFrame = () => {
    stepsPerFrame();
    const total = 300;
    let reveal: RowReveal | undefined;
    cleanups.push(
      $effect.root(() => {
        reveal = createRowReveal(() => total);
      }),
    );
    flushSync();

    expect(queuedFrames).toHaveLength(1);

    return { reveal, total };
  };

  it("coalesces resize measurements into one frame using the latest height", () => {
    const { reveal, total } = mountRowsWithOnePendingFrame();

    reveal?.measure(INITIAL_ROW_BUDGET * 21);
    reveal?.measure(INITIAL_ROW_BUDGET * 23);

    expect(queuedFrames).toHaveLength(2);

    runQueuedFrames();
    flushSync();

    expect(reveal?.reservedHeight).toBe((total - rowCount(reveal)) * 23);
  });

  it("cancels a pending measurement when its list is destroyed", () => {
    let reveal: RowReveal | undefined;
    const cleanup = $effect.root(() => {
      reveal = createRowReveal(() => 300);
    });
    flushSync();
    try {
      reveal?.measure(INITIAL_ROW_BUDGET * 19);

      expect(queuedFrames).toHaveLength(2);
    } finally {
      cleanup();
    }

    expect(cancelAnimationFrame).toHaveBeenCalledWith(2);
  });
});

describe("createRowReveal frame sharing", () => {
  const cleanups: (() => void)[] = [];

  beforeEach(() => {
    queuedFrames = [];
    vi.stubGlobal("requestAnimationFrame", (onFrame: FrameRequestCallback) => {
      queuedFrames.push(onFrame);
      return queuedFrames.length;
    });
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
  });

  afterEach(async () => {
    for (const cleanup of cleanups.splice(0)) {
      cleanup();
    }
    await nextTask();
  });

  const mountTwoWaitingLists = async () => {
    stepsPerFrame();
    let first: RowReveal | undefined;
    let second: RowReveal | undefined;
    cleanups.push(
      $effect.root(() => {
        first = createRowReveal(() => 500);
      }),
    );
    flushSync();
    await nextTask();
    cleanups.push(
      $effect.root(() => {
        second = createRowReveal(() => 500);
      }),
    );
    flushSync();
    return { first, second };
  };

  it("shares each frame between waiting lists instead of finishing the oldest first", async () => {
    const { first, second } = await mountTwoWaitingLists();
    const before = [rowCount(first), rowCount(second)];

    runQueuedFrames();
    flushSync();

    expect(first?.count).toBeGreaterThan(before[0]);
    expect(second?.count).toBeGreaterThan(before[1]);
  });

  it("keeps one frame chain when a step makes another list wait", async () => {
    stepsPerFrame();
    cleanups.push(mountGrowingList());
    flushSync();
    await nextTask();

    expect(queuedFrames).toHaveLength(1);

    runQueuedFrames();

    expect(queuedFrames).toHaveLength(1);
  });
});
