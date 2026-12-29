import { createDeferred } from "#lib/utils/deferred.js";

/** Cloudflare Turnstile's script, loaded once on first use; feedback & sync share it. */
const TURNSTILE_SCRIPT_SRC =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
const TURNSTILE_SCRIPT_TIMEOUT_MS = 10_000;
const GLOBAL_POLL_MS = 50;

/** The download under way, which every caller shares. A failed one leaves nothing behind. */
let loading: Promise<void> | undefined;

/** The script element, on the page & loading. */
const addScript = (onLoad: () => void, onError: () => void): HTMLScriptElement => {
  const script = document.createElement("script");
  script.src = TURNSTILE_SCRIPT_SRC;
  script.async = true;
  script.addEventListener("load", onLoad);
  script.addEventListener("error", onError);
  document.head.append(script);
  return script;
};

const loadScript = async (): Promise<void> => {
  const { promise, reject, resolve } = createDeferred<void>();

  const stop = (): void => {
    clearTimeout(timer);
    clearInterval(poll);
  };
  const fail = (message: string): void => {
    stop();
    // A failed element never loads again, so the next attempt needs a new one.
    script.remove();
    reject(new Error(message));
  };
  // The global decides, not `load`: an earlier attempt's script can still arrive during this one.
  const finishIfReady = (): void => {
    if (globalThis.turnstile) {
      stop();
      resolve();
    }
  };
  const timer = setTimeout(() => {
    fail("Turnstile script load timeout");
  }, TURNSTILE_SCRIPT_TIMEOUT_MS);
  const poll = setInterval(finishIfReady, GLOBAL_POLL_MS);

  const script = addScript(finishIfReady, () => {
    fail("Turnstile script failed to load");
  });
  return promise;
};

const download = async (): Promise<void> => {
  try {
    await loadScript();
  } finally {
    loading = undefined;
  }
};

export const ensureTurnstileScript = (): Promise<void> => {
  if (globalThis.turnstile) {
    return Promise.resolve();
  }
  loading ??= download();
  return loading;
};
