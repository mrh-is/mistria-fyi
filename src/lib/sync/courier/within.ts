import { createDeferred } from "#lib/utils/deferred.js";

/** The longest any one step may hold up the queue, & an update's reload with it. */
const TASK_TIMEOUT_MS = 60_000;

/** `work`'s result, or `fallback` if it hasn't settled in time. Rejections pass through. */
const within = async <Value>(work: Promise<Value>, fallback: Value, ms: number): Promise<Value> => {
  const late = createDeferred<Value>();
  const timer = setTimeout(() => {
    late.resolve(fallback);
  }, ms);
  try {
    return await Promise.race([work, late.promise]);
  } finally {
    clearTimeout(timer);
  }
};

export { TASK_TIMEOUT_MS, within };
