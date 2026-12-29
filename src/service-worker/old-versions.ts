import {
  CLIENT_VERSIONS_CACHE,
  cachesNoPageNeeds,
  readClientVersions,
  rememberClientVersion,
  versionsInUse,
} from "#lib/pwa/client-versions.js";
import { OFFLINE_LOCALES_CACHE } from "#lib/pwa/service-worker-cache/locales.js";
import {
  mayDeleteRetainedCaches,
  obsoleteCaches,
  readRetainedCaches,
  rememberRetainedCaches,
} from "#lib/pwa/service-worker-cache/versions.js";

import { CACHE, LAST_LOCALE, sw, versionCache } from "./scope.js";

/** Every open page in scope, whichever worker (if any) controls it. */
const openClientIds = async (): Promise<Set<string>> => {
  const windows = await sw.clients.matchAll({ includeUncontrolled: true, type: "window" });
  return new Set(windows.map((client) => client.id));
};

// Reports arrive concurrently; each read-modify-write of the record waits for the one before.
let clientVersionWrites: Promise<void> = Promise.resolve();

const writeClientVersion = async (
  previous: Promise<void>,
  clientId: string,
  appVersion: string,
): Promise<void> => {
  await previous;
  try {
    const cache = await caches.open(CLIENT_VERSIONS_CACHE);
    await rememberClientVersion(cache, clientId, {
      openClientIds: await openClientIds(),
      version: appVersion,
    });
  } catch {
    // Out of quota: the page reads as unknown, which keeps every older cache until it reloads.
  }
};

/** Records the version a page reported. Best-effort: an unrecorded page reads as unknown. */
const recordClientVersion = (clientId: string, appVersion: string): Promise<void> => {
  clientVersionWrites = writeClientVersion(clientVersionWrites, clientId, appVersion);
  return clientVersionWrites;
};

/**
 * Deletes the `older` versions' caches that no open page needs (#111): a page still running an
 * older version imports its chunks from that version's cache, since the server no longer has
 * them. Of those, one holding the only copy of the last-used locale's home page stays until this
 * version has cached it (#18). Records what it kept, so a later message can finish the job.
 */
const deleteObsoleteCaches = async (older: readonly string[]): Promise<void> => {
  const [lastLocale, clientVersions, openClients] = await Promise.all([
    LAST_LOCALE.read(),
    caches.open(CLIENT_VERSIONS_CACHE).then(readClientVersions),
    openClientIds(),
  ]);
  const unneeded = cachesNoPageNeeds(
    older,
    versionsInUse(clientVersions, openClients),
    versionCache,
  );
  const obsolete = await obsoleteCaches(
    caches,
    { current: CACHE, older: unneeded },
    { base: sw.registration.scope, lastLocale },
  );
  await Promise.all(obsolete.map((name) => caches.delete(name)));
  const kept = older.filter((name) => !obsolete.includes(name));
  try {
    await rememberRetainedCaches(await caches.open(OFFLINE_LOCALES_CACHE), kept);
  } catch {
    // Out of quota: a kept cache then waits for the next version's activation to go.
  }
};

/**
 * Deletes the caches this version's activation kept, once no open page runs their version and this
 * version has the home page they were kept for. Runs on page messages, since a closing or
 * reloading page tells the worker nothing; the next page to report its version settles it.
 * Only the active worker does, and only with no other version installing or waiting: that version
 * hears the same page messages, and a rollback's may reuse a kept cache's name. Browsers without
 * `self.serviceWorker` leave kept caches to the next activation.
 */
const deleteRetainedCaches = async (): Promise<void> => {
  const self: ServiceWorker | undefined = (sw as Partial<ServiceWorkerGlobalScope>).serviceWorker;
  if (!mayDeleteRetainedCaches(self?.state, sw.registration)) {
    return;
  }
  const retained = await readRetainedCaches(await caches.open(OFFLINE_LOCALES_CACHE));
  const existing = new Set(await caches.keys());
  const older = retained.filter((name) => name !== CACHE && existing.has(name));
  if (older.length > 0) {
    await deleteObsoleteCaches(older);
  }
};

const handleClientVersion = async (clientId: string, clientVersion: string): Promise<void> => {
  await recordClientVersion(clientId, clientVersion);
  // A page reporting in may be the reload that frees an older version's cache.
  await deleteRetainedCaches();
};

export { deleteObsoleteCaches, deleteRetainedCaches, handleClientVersion };
