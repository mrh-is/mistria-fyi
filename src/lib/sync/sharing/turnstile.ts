import { ensureTurnstileScript } from "#lib/turnstile.js";
import { createDeferred } from "#lib/utils/deferred.js";

/**
 * The dedicated invisible Turnstile widget for mailbox creation, with the relay's `sync-create`
 * action (`relay/README.md` § Maintainer launch). It's separate from the feedback widget, and its
 * site key is public.
 */
const SYNC_TURNSTILE_SITE_KEY = "0x4AAAAAAFtIVmbS8YY4O4dt";

const SYNC_TURNSTILE_ACTION = "sync-create";

/** How long the invisible widget may take, so a widget that never calls back can't hang a share. */
const SYNC_TURNSTILE_TIMEOUT_MS = 30_000;

/** Renders the invisible widget in `container`, waits for its token, & removes it. */
const solveWidget = async (
  turnstile: NonNullable<typeof globalThis.turnstile>,
  container: HTMLElement,
): Promise<string> => {
  const { promise, reject, resolve } = createDeferred<string>();
  const deadline = setTimeout(() => {
    reject(new Error("Turnstile timed out"));
  }, SYNC_TURNSTILE_TIMEOUT_MS);
  let widgetId: string | undefined;
  try {
    widgetId = turnstile.render(container, {
      action: SYNC_TURNSTILE_ACTION,
      callback: resolve,
      "error-callback": (code) => {
        reject(new Error(`Turnstile failed: ${code}`));
      },
      "expired-callback": () => {
        reject(new Error("Turnstile expired"));
      },
      sitekey: SYNC_TURNSTILE_SITE_KEY,
    });
    return await promise;
  } finally {
    clearTimeout(deadline);
    if (widgetId !== undefined) {
      turnstile.remove(widgetId);
    }
  }
};

/** Runs the invisible widget once & resolves with its token. */
const syncTurnstileToken = async (): Promise<string> => {
  await ensureTurnstileScript();
  const { turnstile } = globalThis;
  if (!turnstile) {
    throw new Error("Turnstile unavailable");
  }
  const container = document.createElement("div");
  container.hidden = true;
  document.body.append(container);
  try {
    return await solveWidget(turnstile, container);
  } finally {
    container.remove();
  }
};

let turnstileToken: () => Promise<string> = syncTurnstileToken;

/** Swaps the Turnstile token source, for tests. */
const setTurnstileTokenSource = (source: () => Promise<string>): void => {
  turnstileToken = source;
};

/** A token for creating one mailbox, from the current source. */
const requestTurnstileToken = (): Promise<string> => turnstileToken();

export { requestTurnstileToken, setTurnstileTokenSource, syncTurnstileToken };
