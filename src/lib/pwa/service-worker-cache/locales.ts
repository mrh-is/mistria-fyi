import type { LocaleCode } from "#lib/types/locale.js";
import { LOCALE_CODES } from "#lib/types/locale.js";
import type { Mutable } from "#lib/utils/mutable.js";

/** Persists across versions: which locales the player has asked to keep available offline. */
const OFFLINE_LOCALES_CACHE = "offline-locales-v1";

const OFFLINE_LOCALES_KEY = "/__offline-locales";

/** In {@link OFFLINE_LOCALES_CACHE} too: the locale of the player's most recent page. */
const LAST_LOCALE_KEY = "/__last-locale";

/** The locale the player last browsed in, which an offline launch at a bare path opens. */
interface LastLocaleStore {
  readonly read: () => Promise<LocaleCode | undefined>;
  /** Best-effort: resolves once written, or once the write has failed, and never rejects. */
  readonly remember: (locale: LocaleCode) => Promise<void>;
}

/**
 * Page → service worker: cache every name chunk for these locales, now and after each update. A
 * message sent with a `MessagePort` gets a {@link CacheLocalesReply} on it once caching settles.
 */
const CACHE_LOCALES_MESSAGE = "mfg:cache-locales";

interface CacheLocalesMessage {
  /**
   * The locale the page is showing, when the page sends it. The worker records it as the
   * last-used locale and caches its home page for an offline launch (#728).
   */
  readonly current?: string;
  readonly locales: readonly string[];
  readonly type: typeof CACHE_LOCALES_MESSAGE;
}

/** The chunk paths still missing from the worker's cache after it tried to fetch them. */
interface CacheLocalesReply {
  readonly failed: readonly string[];
}

/** Name-chunk paths per locale, as the build hands them to the service worker. */
type LocaleNameChunks = Readonly<Record<string, readonly string[]>>;

type LocaleCache = Pick<Cache, "add" | "match">;

type OfflineLocalesCache = Pick<Cache, "match" | "put">;

/**
 * Caches every name chunk for `locales` that isn't cached yet. Best-effort: each chunk is fetched
 * independently, so one failure (the network dropping mid-download) keeps the chunks that did
 * arrive, and the next request retries only what's missing. Resolves with the paths that failed.
 */
const cacheLocaleChunks = async (
  cache: LocaleCache,
  locales: readonly string[],
  chunks: LocaleNameChunks,
): Promise<string[]> => {
  const paths = [...new Set(locales.flatMap((locale) => chunks[locale] ?? []))];
  const results = await Promise.allSettled(
    paths.map(async (path) => {
      if (await cache.match(path)) {
        return;
      }
      await cache.add(path);
    }),
  );
  return paths.filter((_value, index) => results[index]?.status === "rejected");
};

/**
 * The known locales a page asked the service worker to cache, or `undefined` for any other
 * message. Unknown locales are dropped rather than trusted.
 */
const parseCacheLocalesMessage = (
  data: unknown,
  chunks: LocaleNameChunks,
): string[] | undefined => {
  if (typeof data !== "object" || data === null) {
    return undefined;
  }
  const { locales, type } = data as Partial<Mutable<CacheLocalesMessage>>;
  if (type !== CACHE_LOCALES_MESSAGE || !Array.isArray(locales)) {
    return undefined;
  }
  return [...new Set(locales)].filter((locale) => Object.hasOwn(chunks, locale));
};

/** The known locale a cache-locales message says the page is showing, if it names one. */
const parseCurrentLocale = (data: unknown): LocaleCode | undefined => {
  if (typeof data !== "object" || data === null) {
    return undefined;
  }
  const { current, type } = data as Partial<CacheLocalesMessage>;
  if (type !== CACHE_LOCALES_MESSAGE) {
    return undefined;
  }
  return LOCALE_CODES.find((locale) => locale === current);
};

/**
 * Persists the last-used locale in `openCache`'s cache. Writes run one at a time in call order, so
 * the stored value is always the latest one remembered. Writes are best-effort and never reject; a
 * failed one is retried by the next call. Reads drop a corrupt or unknown record.
 *
 * Nothing is kept in memory: during an update, the active and the new version's worker each hold a
 * store over the same record, and either may write it (#18). Every read & write goes to the cache.
 */
const lastLocaleStore = (openCache: () => Promise<OfflineLocalesCache>): LastLocaleStore => {
  let writes: Promise<void> = Promise.resolve();
  const write = async (locale: LocaleCode, previous: Promise<void>): Promise<void> => {
    await previous;
    try {
      const cache = await openCache();
      await cache.put(LAST_LOCALE_KEY, Response.json(locale));
    } catch {
      // Best-effort: the next call writes again.
    }
  };
  return {
    async read(): Promise<LocaleCode | undefined> {
      // After the writes this store started, so a read never misses its own latest locale.
      await writes;
      try {
        const cache = await openCache();
        const response = await cache.match(LAST_LOCALE_KEY);
        const stored: unknown = await response?.json();
        return LOCALE_CODES.find((locale) => locale === stored);
      } catch {
        // An unreadable or corrupt record reads as no record.
        return undefined;
      }
    },
    remember(locale) {
      writes = write(locale, writes);
      return writes;
    },
  };
};

/** The locales the player has asked to keep offline, across every version so far. */
const readOfflineLocales = async (cache: OfflineLocalesCache): Promise<string[]> => {
  const response = await cache.match(OFFLINE_LOCALES_KEY);
  if (!response) {
    return [];
  }
  try {
    const locales: unknown = await response.json();
    return Array.isArray(locales)
      ? locales.filter((locale): locale is string => typeof locale === "string")
      : [];
  } catch {
    return [];
  }
};

/** Adds `locales` to the persisted offline set, so the next version's install caches them too. */
const rememberOfflineLocales = async (
  cache: OfflineLocalesCache,
  locales: readonly string[],
): Promise<void> => {
  const remembered = await readOfflineLocales(cache);
  const next = [...new Set([...remembered, ...locales])].toSorted();
  if (next.length === remembered.length) {
    return;
  }
  await cache.put(OFFLINE_LOCALES_KEY, Response.json(next));
};

export {
  CACHE_LOCALES_MESSAGE,
  cacheLocaleChunks,
  lastLocaleStore,
  OFFLINE_LOCALES_CACHE,
  parseCacheLocalesMessage,
  parseCurrentLocale,
  readOfflineLocales,
  rememberOfflineLocales,
};
export type {
  CacheLocalesMessage,
  CacheLocalesReply,
  LastLocaleStore,
  LocaleNameChunks,
  OfflineLocalesCache,
};
