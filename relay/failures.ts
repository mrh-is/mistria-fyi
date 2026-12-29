import type { Stateful } from "#lib/utils/mutable.js";

import type { Env, FailureKind } from "./shared.js";
import { control } from "./shared.js";

/** An isolate sends its pending counts at most this often, so an outage can't flood the singleton. */
const FAILURE_FLUSH_INTERVAL = 10_000;

/** Failures this isolate hasn't sent yet, & when it last sent some. */
const pendingFailures = new Map<FailureKind, number>();

let lastFailureFlush = 0;

let scheduledFailureFlush: { due: number } | undefined;

/**
 * Names an exception by allowlisted traits only: the runtime's `overloaded` & `retryable` flags
 * mark Durable Object & storage trouble, & the built-in error types a code bug throws. The message
 * never leaves this function.
 */
const failureKind = (error: unknown): FailureKind => {
  if (typeof error === "object" && error !== null) {
    const flags = error as { overloaded?: unknown; retryable?: unknown };
    if (flags.overloaded === true) {
      return "object-overloaded";
    }
    if (flags.retryable === true) {
      return "object-transient";
    }
  }
  if (
    error instanceof TypeError ||
    error instanceof RangeError ||
    error instanceof ReferenceError ||
    error instanceof SyntaxError
  ) {
    return "code-error";
  }
  return "unexpected-error";
};

/**
 * Counts a failure & schedules at most one flush per isolate, even if no more requests arrive.
 * The request scheduling the flush keeps its own timer & send alive after the response.
 */
const recordFailure = (env: Env, ctx: Stateful<ExecutionContext>, kind: FailureKind): void => {
  pendingFailures.set(kind, (pendingFailures.get(kind) ?? 0) + 1);
  const now = Date.now();
  // If a request's timer was canceled, a later failure can take over once it was due.
  if (scheduledFailureFlush && now < scheduledFailureFlush.due) {
    return;
  }
  // The clock can move back, so wait no longer than one interval.
  const flush = {
    due:
      now +
      Math.min(
        FAILURE_FLUSH_INTERVAL,
        Math.max(0, lastFailureFlush + FAILURE_FLUSH_INTERVAL - now),
      ),
  };
  scheduledFailureFlush = flush;
  ctx.waitUntil(flushFailures(env, flush));
};

const flushFailures = async (env: Env, flush: Readonly<{ due: number }>): Promise<void> => {
  const delay = flush.due - Date.now();
  if (delay > 0) {
    await scheduler.wait(delay);
  }
  if (scheduledFailureFlush === flush) {
    scheduledFailureFlush = undefined;
    await sendFailures(env);
  }
};

const sendFailures = async (env: Env): Promise<void> => {
  lastFailureFlush = Date.now();
  const batch = JSON.stringify(Object.fromEntries(pendingFailures));
  pendingFailures.clear();
  try {
    await control(env).fetch("https://control/failure", { body: batch, method: "POST" });
  } catch {
    // The singleton may share the outage being counted.
  }
};

export { failureKind, recordFailure };
