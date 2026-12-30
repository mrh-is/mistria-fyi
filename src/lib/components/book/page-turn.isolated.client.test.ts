import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TURNING_CLASS, turnPage } from "#lib/components/book/page-turn.js";

const motion = vi.hoisted(() => ({ prefersReducedMotion: { current: false } }));
vi.mock(import("svelte/motion"), () => motion as never);

interface TransitionStub {
  finish: () => void;
  finished: Promise<undefined>;
  ready: Promise<void>;
  updateCallbackDone: Promise<void>;
}

const transitions: TransitionStub[] = [];

const startViewTransition = vi.fn<(update: () => Promise<void>) => TransitionStub>((update) => {
  const { promise: finished, resolve } = Promise.withResolvers<undefined>();
  const transition = {
    finish: () => {
      resolve(undefined);
    },
    finished,
    ready: Promise.resolve(),
    updateCallbackDone: update(),
  };
  transitions.push(transition);
  return transition;
});

const navigation = (from: string, to: string) =>
  ({
    complete: Promise.resolve(),
    from: { url: new URL(from, "https://mistria.fyi") },
    to: { url: new URL(to, "https://mistria.fyi") },
  }) as Parameters<typeof turnPage>[0];

/** Leaves the next turn waiting for the browser, & returns the function that starts it. */
const holdNextTurn = () => {
  let start: (() => Promise<void>) | undefined;
  startViewTransition.mockImplementationOnce((update) => {
    start = update;
    return {
      finish: () => {},
      finished: Promise.resolve(undefined),
      ready: Promise.resolve(),
      updateCallbackDone: Promise.resolve(),
    };
  });
  return async () => start?.();
};

const setUp = () => {
  Object.defineProperty(document, "startViewTransition", {
    configurable: true,
    value: startViewTransition,
  });
  // The stub has no snapshots, so the turn's animations have no pseudo-elements to run on.
  vi.spyOn(document.documentElement, "animate").mockReturnValue({} as Animation);
};

const cleanUp = () => {
  motion.prefersReducedMotion.current = false;
  startViewTransition.mockClear();
  transitions.length = 0;
  vi.restoreAllMocks();
  Reflect.deleteProperty(document, "startViewTransition");
  document.documentElement.classList.remove(TURNING_CLASS);
};

describe(turnPage, () => {
  beforeEach(setUp);

  afterEach(cleanUp);

  it("turns the page when a client-side navigation changes the path", async () => {
    const pending = turnPage(navigation("/en/almanac", "/en/museum"));

    expect(pending).toBeInstanceOf(Promise);

    await pending;

    expect(startViewTransition).toHaveBeenCalledTimes(1);
    expect(document.documentElement.classList).toContain(TURNING_CLASS);
  });

  it("scopes its styles to the turn, dropping them once it finishes", async () => {
    await turnPage(navigation("/en/almanac", "/en/museum"));

    expect(document.documentElement.classList).toContain(TURNING_CLASS);

    transitions[0]?.finish();

    await vi.waitFor(() => {
      expect(document.documentElement.classList).not.toContain(TURNING_CLASS);
    });
  });

  it("handles a turn whose navigation another one replaced", async () => {
    // Vitest fails the run if the turn leaves this rejection unhandled.
    await turnPage({
      ...navigation("/en/almanac", "/en/museum"),
      complete: Promise.reject(new Error("navigation aborted")),
    });

    transitions[0]?.finish();

    await vi.waitFor(() => {
      expect(document.documentElement.classList).not.toContain(TURNING_CLASS);
    });
  });

  it("keeps the styles for a newer turn when an older one finishes", async () => {
    await turnPage(navigation("/en/almanac", "/en/museum"));
    await turnPage(navigation("/en/museum", "/en/skills"));
    transitions[0]?.finish();
    await transitions[0]?.finished;
    await Promise.resolve();
    await Promise.resolve();

    expect(document.documentElement.classList).toContain(TURNING_CLASS);

    transitions[1]?.finish();

    await vi.waitFor(() => {
      expect(document.documentElement.classList).not.toContain(TURNING_CLASS);
    });
  });

  it("holds a return to the same page until the turn it replaces has started", async () => {
    const start = holdNextTurn();
    const order: string[] = [];
    const commit = async (name: string, waiting: Promise<void> | undefined) => {
      await waiting;
      order.push(name);
    };
    const back = commit("back", turnPage(navigation("/en/recipes", "/en")));
    const forward = commit("forward", turnPage(navigation("/en/recipes", "/en/recipes")));

    expect(order).toStrictEqual([]);

    await start();
    await Promise.all([back, forward]);

    expect(order).toStrictEqual(["back", "forward"]);
    expect(turnPage(navigation("/en", "/en"))).toBeUndefined();
  });

  it("cuts straight to the next page under reduced motion", () => {
    motion.prefersReducedMotion.current = true;

    expect(turnPage(navigation("/en/almanac", "/en/museum"))).toBeUndefined();
    expect(startViewTransition).not.toHaveBeenCalled();
  });

  it("cuts straight to the next page without view transitions", () => {
    Reflect.deleteProperty(document, "startViewTransition");

    expect(turnPage(navigation("/en/almanac", "/en/museum"))).toBeUndefined();
  });

  it("doesn't turn the page for a query change on the same page", () => {
    expect(turnPage(navigation("/en/everything", "/en/everything?group=source"))).toBeUndefined();
    expect(startViewTransition).not.toHaveBeenCalled();
  });
});
