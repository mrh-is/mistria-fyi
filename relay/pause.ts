import { HTTP_CONTENT_TOO_LARGE } from "./http-status.js";
import type { Env } from "./shared.js";
import { MAX_SMALL_BODY, bodyBytes, control, json } from "./shared.js";

/** How long a Worker isolate trusts its last look at the kill switch. See relay/README.md. */
const PAUSE_CHECK_INTERVAL = 30_000;

/** This isolate's last look at the kill switch; `until` is 0 when no pause was ever set. */
let pauseCheck: { checkedAt: number; until: number } | undefined;

/**
 * The kill switch's end time, from this isolate's cache when it's fresh. A pause reaches every
 * isolate within {@link PAUSE_CHECK_INTERVAL}, so reads & uploads skip the singleton otherwise.
 */
const pauseEnd = async (env: Env): Promise<number> => {
  const now = Date.now();
  if (
    pauseCheck &&
    now >= pauseCheck.checkedAt &&
    now < pauseCheck.checkedAt + PAUSE_CHECK_INTERVAL
  ) {
    return pauseCheck.until;
  }
  const gate = await control(env).fetch("https://control/gate");
  if (!gate.ok) {
    throw new Error("Relay control gate failed");
  }
  const { until } = await gate.json<{ until: number }>();
  // An admin pause this isolate handled meanwhile is newer than this answer; keep it.
  if (!pauseCheck || pauseCheck.checkedAt <= now) {
    pauseCheck = { checkedAt: now, until };
  }
  return until;
};

const setPause = async (request: Request, env: Env): Promise<Response> => {
  const body = await bodyBytes(request, MAX_SMALL_BODY);
  if (!body) {
    return json("too-large", HTTP_CONTENT_TOO_LARGE);
  }
  const response = await control(env).fetch(
    new Request("https://control/pause", { body, method: "PUT" }),
  );
  if (response.ok) {
    // This isolate applies its own change at once; the others within the check interval.
    const { until } = await response.clone().json<{ until: number }>();
    pauseCheck = { checkedAt: Date.now(), until };
  }
  return response;
};

export { pauseEnd, setPause };
