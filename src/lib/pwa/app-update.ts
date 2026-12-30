import { CLIENT_VERSION_MESSAGE } from "#lib/pwa/client-versions.js";
import type { ClientVersionMessage } from "#lib/pwa/client-versions.js";

/** Failed installs retry on user/browser events at most this often. */
const UPDATE_CHECK_INTERVAL_MS = 300_000;
const UPDATE_RETRY_INTERVAL_MS = 3_600_000;

interface AppUpdateOptions {
  readonly container?: UpdateContainer;
  readonly events?: Pick<Window, "addEventListener">;
  readonly now?: () => number;
  /**
   * Called once, when this page runs an older version than the newest one: a new worker has taken
   * control, or a deploy was detected with no worker to install it. Reloading then loads the new
   * version; the caller picks the moment.
   */
  readonly onUpdateReady: () => void;
  readonly visibility?: Pick<
    Document,
    "addEventListener" | "removeEventListener" | "visibilityState"
  >;
}

type UpdateContainer = Pick<
  ServiceWorkerContainer,
  "addEventListener" | "controller" | "ready" | "removeEventListener"
>;

interface UpdateInstaller {
  /** Notes that a worker failed to install, so the next event retries it. */
  readonly installFailed: () => void;
  readonly register: (registration: ServiceWorkerRegistration) => void;
  readonly retry: () => void;
  /** Installs the detected version, retrying hourly until it's on its way in. */
  readonly start: () => void;
  readonly stop: () => void;
}

/** Asks the browser for the new version. Returns whether it still needs a retry. */
const requestUpdate = async (registration: ServiceWorkerRegistration): Promise<boolean> => {
  try {
    await registration.update();
  } catch {
    // Offline or a failed install: retry on an event or the hourly fallback.
  }
  return !isInstalling(registration);
};

/**
 * Whether a new version is on its way in, so no retry is needed. If it fails, `installFailed` marks
 * one.
 */
const isInstalling = ({ installing, waiting }: ServiceWorkerRegistration): boolean =>
  Boolean(installing ?? waiting);

const createUpdateInstaller = (now: () => number): UpdateInstaller => {
  let registration: ServiceWorkerRegistration | undefined;
  let state: "idle" | "started" | "stopped" = "idle";
  let lastCheck = -Infinity;
  let checking = false;
  let retryNeeded = false;
  let retryTimer: ReturnType<typeof setInterval> | undefined;

  const install = async (): Promise<void> => {
    if (state === "stopped" || !registration || checking) {
      return;
    }
    retryNeeded = false;
    if (isInstalling(registration)) {
      return;
    }
    checking = true;
    lastCheck = now();
    retryNeeded = await requestUpdate(registration);
    checking = false;
  };

  const retry = (): void => {
    if (retryNeeded && now() - lastCheck >= UPDATE_CHECK_INTERVAL_MS) {
      void install();
    }
  };

  return {
    installFailed: () => {
      retryNeeded = state === "started";
    },
    register: (ready) => {
      registration = ready;
      if (state === "started") {
        void install();
      }
    },
    retry,
    start: () => {
      state = "started";
      retryTimer = setInterval(retry, UPDATE_RETRY_INTERVAL_MS);
      void install();
    },
    stop: () => {
      state = "stopped";
      clearInterval(retryTimer);
    },
  };
};

/** Where the page hears that it woke up, until the signal aborts. */
type WakeSources = { readonly signal: AbortSignal } & Required<
  Pick<AppUpdateOptions, "events" | "visibility">
>;

/** Retries an unfinished install when the page wakes up or a worker fails to install. */
const watchInstalls = (
  registration: ServiceWorkerRegistration,
  installer: UpdateInstaller,
  { events, signal, visibility }: WakeSources,
): void => {
  const track = (worker: null | ServiceWorker): void => {
    worker?.addEventListener(
      "statechange",
      () => {
        if (worker.state === "redundant") {
          installer.installFailed();
        }
      },
      { signal },
    );
  };
  track(registration.installing);
  registration.addEventListener(
    "updatefound",
    () => {
      track(registration.installing);
    },
    { signal },
  );
  visibility.addEventListener(
    "visibilitychange",
    () => {
      if (visibility.visibilityState === "visible") {
        installer.retry();
      }
    },
    { signal },
  );
  events.addEventListener("focus", installer.retry, { signal });
  events.addEventListener("online", installer.retry, { signal });
};

const watchRegistration = async (
  container: UpdateContainer,
  installer: UpdateInstaller,
  sources: WakeSources,
): Promise<void> => {
  const registration = await container.ready;
  if (!sources.signal.aborted) {
    watchInstalls(registration, installer, sources);
    installer.register(registration);
  }
};

/**
 * Calls `onReplaced` when a new version takes control. Only a replaced controller means one: the
 * first install claiming a page that loaded without one isn't an update, since that page is already
 * on the newest version.
 */
const watchController = (
  container: UpdateContainer,
  onReplaced: () => void,
  signal: AbortSignal,
): void => {
  let controlled = Boolean(container.controller);
  container.addEventListener(
    "controllerchange",
    () => {
      const wasControlled = controlled;
      controlled = true;
      if (wasControlled) {
        onReplaced();
      }
    },
    { signal },
  );
};

/**
 * Installs a detected deploy and reports when this page falls behind it. A new worker activates
 * on its own once installed (it calls `skipWaiting()`), keeping older versions' caches for the
 * pages still running them, so no tab has to consent. Detection belongs to SvelteKit; browser
 * events only retry an unsuccessful install.
 */
const watchForAppUpdate = ({
  container = "serviceWorker" in navigator ? navigator.serviceWorker : undefined,
  events = globalThis,
  now = Date.now,
  onUpdateReady,
  visibility = document,
}: AppUpdateOptions): { newVersionDetected: () => void; stop: () => void } => {
  const controller = new AbortController();
  const { signal } = controller;
  const installer = createUpdateInstaller(now);
  let announced = false;
  let detected = false;

  const announce = (): void => {
    if (signal.aborted || announced) {
      return;
    }
    announced = true;
    installer.stop();
    onUpdateReady();
  };

  if (container) {
    watchController(container, announce, signal);
    void watchRegistration(container, installer, { events, signal, visibility });
  }

  return {
    newVersionDetected: () => {
      if (signal.aborted || announced || detected) {
        return;
      }
      detected = true;
      if (container?.controller) {
        installer.start();
      } else {
        // No worker to install it: a reload from the network loads the new version.
        announce();
      }
    },
    stop: () => {
      controller.abort();
      installer.stop();
    },
  };
};

/**
 * Tells the active service worker which version this page runs. The worker keeps that version's
 * cache until no open page reports it, so the page can keep importing its own chunks after a newer
 * version takes over.
 */
const reportClientVersion = (
  version: string,
  container?: Pick<ServiceWorkerContainer, "ready">,
): void => {
  // The DOM types promise a container, but browsers omit it outside secure contexts.
  const target = container ?? ("serviceWorker" in navigator ? navigator.serviceWorker : undefined);
  if (!target) {
    return;
  }
  const message: ClientVersionMessage = { type: CLIENT_VERSION_MESSAGE, version };
  void (async () => {
    const registration = await target.ready;
    registration.active?.postMessage(message);
  })();
};

export {
  reportClientVersion,
  UPDATE_CHECK_INTERVAL_MS,
  UPDATE_RETRY_INTERVAL_MS,
  watchForAppUpdate,
};
