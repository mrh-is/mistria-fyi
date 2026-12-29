import type { LocaleCode } from "#lib/types/locale.js";

import type { OfflineLocalesCache } from "./locales.js";

/**
 * Page → waiting service worker: take over now. Sent only by tabs from releases before #111, when
 * the player accepts their update prompt; current versions activate on their own once installed.
 * Still honored, so those tabs aren't stranded (see docs/app-architecture.md's public contract).
 */
const SKIP_WAITING_MESSAGE = "mfg:skip-waiting";

interface CacheVersions {
  readonly current: string;
  readonly older: readonly string[];
}

interface LocaleHome {
  readonly base: string;
  readonly lastLocale: LocaleCode | undefined;
}

/**
 * Which of the `older` versions' caches `current` can delete: all of them, except one holding the
 * only copy of `lastLocale`'s home page. That page is where an offline launch lands, and the new
 * version's own fetch of it may have failed (a dropped connection during install, or a switch made
 * offline). Copying it across isn't an option, since it imports its own version's chunks, so the
 * older cache stays, chunks and all, until `current` has the page (#18).
 */
const obsoleteCaches = async (
  storage: Readonly<{ open: (name: string) => Promise<Pick<Cache, "match">> }>,
  { current, older }: CacheVersions,
  { lastLocale, base }: LocaleHome,
): Promise<string[]> => {
  if (!lastLocale) {
    return [...older];
  }
  const home = new URL(`/${lastLocale}`, base).href;
  const holdsHome = async (name: string): Promise<boolean> => {
    const cache = await storage.open(name);
    return (await cache.match(home)) !== undefined;
  };
  if (await holdsHome(current)) {
    return [...older];
  }
  const held = await Promise.all(older.map(async (name) => holdsHome(name)));
  // `older` is in creation order, so one cache at most stays: the newest that holds the page.
  const kept = held.lastIndexOf(true);
  return older.filter((_value, index) => index !== kept);
};

/**
 * Whether a worker may delete the caches its activation kept: only once activated, and only with no
 * other version installing or waiting. Cache names are deterministic per commit, so a rollback's
 * new version can reuse a kept name; the next activation sweeps whatever this skips.
 */
const mayDeleteRetainedCaches = (
  state: ServiceWorkerState | undefined,
  registration: Readonly<{ installing: unknown; waiting: unknown }>,
): boolean =>
  state === "activated" && registration.installing === null && registration.waiting === null;

/**
 * In {@link OFFLINE_LOCALES_CACHE}: older versions' caches an activation kept for their home page.
 * Only these may be deleted later, outside an activation, since any other cache might belong to a
 * newer version that's installing.
 */
const RETAINED_CACHES_KEY = "/__retained-caches";

/** The older versions' caches the last activation kept; a corrupt record reads as none. */
const readRetainedCaches = async (cache: OfflineLocalesCache): Promise<string[]> => {
  try {
    const response = await cache.match(RETAINED_CACHES_KEY);
    const names: unknown = await response?.json();
    return Array.isArray(names) ? names.filter((name) => typeof name === "string") : [];
  } catch {
    return [];
  }
};

const rememberRetainedCaches = async (
  cache: OfflineLocalesCache,
  names: readonly string[],
): Promise<void> => {
  await cache.put(RETAINED_CACHES_KEY, Response.json(names));
};

/** Whether a page asked the waiting service worker to take over. */
const isSkipWaitingRequest = (data: unknown): boolean =>
  typeof data === "object" &&
  data !== null &&
  (data as { type?: unknown }).type === SKIP_WAITING_MESSAGE;

export {
  isSkipWaitingRequest,
  mayDeleteRetainedCaches,
  obsoleteCaches,
  readRetainedCaches,
  rememberRetainedCaches,
  SKIP_WAITING_MESSAGE,
};
