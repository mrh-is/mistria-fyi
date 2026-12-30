import { HTTP_FORBIDDEN, HTTP_GONE, HTTP_NOT_FOUND } from "#lib/utils/http-status.js";
import { MS_PER_DAY } from "#lib/utils/units.js";

import type { CacheExchange } from "./best-effort.js";
import { bestEffort } from "./best-effort.js";

const MAX_SPRITE_ENTRIES = 400;

type SpriteCache = Pick<Cache, "delete" | "keys" | "match" | "put">;

interface SpriteRequestDependencies {
  readonly cache: SpriteCache;
  readonly fetcher: (request: Request) => Promise<Response>;
  readonly maxEntries?: number;
  /** Keeps the worker alive for cache writes that settle after the response is returned. */
  readonly waitUntil: (promise: Promise<unknown>) => void;
}

/**
 * Stores a sprite and enforces the cache's bounds. A sprite from an older `?g=` generation than
 * this one is stale art, so it goes at once rather than waiting to age out. Past that, the entry
 * bound evicts from the front of `keys()`, which is insertion order; {@link fetchSpriteRequest}
 * re-inserts on every hit, so the front is the least recently used.
 *
 * Only this sprite's own generation is evictable. A tab still running an older deploy must not
 * push out a newer deploy's art, so when newer sprites fill the cache, the older sprite just
 * stored is the one that goes.
 */
const cacheSpriteResponse = async (
  cache: SpriteCache,
  { request, response }: CacheExchange,
  maxEntries = MAX_SPRITE_ENTRIES,
): Promise<void> => {
  await cache.put(request, stampSprite(response));
  const generation = spriteGeneration(request.url);
  const keys = await cache.keys();
  const stale = keys.filter((key) => spriteGeneration(key.url) < generation);
  const evictable = keys.filter((key) => spriteGeneration(key.url) === generation);
  const excess = keys.length - stale.length - maxEntries;
  await Promise.all(
    [...stale, ...evictable.slice(0, Math.max(0, excess))].map((key) => cache.delete(key)),
  );
};

/** Statuses that mean a sprite was withdrawn on purpose (a takedown), not that the network hiccuped. */
const WITHDRAWN_SPRITE_STATUSES: ReadonlySet<number> = new Set([
  HTTP_FORBIDDEN,
  HTTP_NOT_FOUND,
  HTTP_GONE,
]);

/** A cached sprite younger than this (by its worker-set stamp) isn't revalidated on a hit. */
const SPRITE_REVALIDATE_AFTER_MS = MS_PER_DAY;

/** Revalidations in flight, by sprite URL, so concurrent hits share one request & one outcome. */
const spriteRevalidations = new Map<string, Promise<void>>();

const fetchUncachedSprite = async (
  request: Request,
  { cache, fetcher, maxEntries, waitUntil }: SpriteRequestDependencies,
): Promise<Response> => {
  let response: Response;
  try {
    response = await fetcher(request);
  } catch {
    return Response.error();
  }
  if (response.ok) {
    const copy = response.clone();
    waitUntil(
      bestEffort(() => cacheSpriteResponse(cache, { request, response: copy }, maxEntries)),
    );
  }
  return response;
};

/**
 * Serves a sprite stale-while-revalidate. A cached copy returns at once, so sprites keep working
 * offline. Once its cached-at stamp is a day old (or missing), a background request revalidates it so
 * removing a sprite from the bucket reaches installed clients: a fresh response replaces the entry,
 * a 403/404/410 evicts it so the next render shows the placeholder, & anything else (offline, a 5xx)
 * leaves it alone. A younger copy makes no request. The revalidation bypasses the HTTP cache,
 * because the one-day `max-age` would otherwise answer it locally. Withdrawal is only visible when
 * the answer is CORS-readable (see docs/takedown.md); a blocked response is a rejected fetch and
 * keeps the entry. A miss fetches, caches a successful response, and returns it. Cache writes are
 * best-effort and happen off the response path.
 */
const fetchSpriteRequest = async (
  request: Request,
  dependencies: SpriteRequestDependencies,
): Promise<Response> => {
  const { cache } = dependencies;
  const cached = await cache.match(request);
  if (cached) {
    dependencies.waitUntil(
      bestEffort(() =>
        isSpriteStale(cached)
          ? revalidateSprite(request, dependencies)
          : touchSprite(request, cache),
      ),
    );
    return cached;
  }
  return fetchUncachedSprite(request, dependencies);
};

/**
 * Header recording when a sprite was cached. The worker stamps it itself because `Date` is not a
 * CORS-safelisted header, so a cross-origin sprite response doesn't expose it to script.
 */
const SPRITE_CACHED_AT_HEADER = "x-sprite-cached-at";

/** A copy of `response` stamped with the current time; its body moves to the copy. */
const stampSprite = (response: Response): Response => {
  const headers = new Headers(response.headers);
  headers.set(SPRITE_CACHED_AT_HEADER, String(Date.now()));
  return new Response(response.body, {
    headers,
    status: response.status,
    statusText: response.statusText,
  });
};

/** Whether a cached sprite is due for revalidation; an unstamped (older) entry is, once. */
const isSpriteStale = (cached: Response): boolean => {
  const cachedAt = Number(cached.headers.get(SPRITE_CACHED_AT_HEADER));
  return !(Date.now() - cachedAt < SPRITE_REVALIDATE_AFTER_MS);
};

/**
 * Moves a sprite to the back of the eviction order by putting its stored copy again, which replaces
 * the entry in one step: a rejected write leaves the old copy. Skips a sprite that was evicted since.
 */
const touchSprite = async (request: Request, cache: SpriteCache): Promise<void> => {
  const current = await cache.match(request);
  if (current) {
    await cache.put(request, current);
  }
};

const refreshSprite = async (
  request: Request,
  dependencies: SpriteRequestDependencies,
): Promise<void> => {
  const { cache, maxEntries } = dependencies;
  let response: Response | undefined;
  try {
    response = await dependencies.fetcher(new Request(request, { cache: "no-cache" }));
  } catch {
    // Offline or CORS-blocked: keep serving the cached copy.
  }
  if (response?.ok === true) {
    // Only refresh an entry that is still cached; put replaces it without a delete-first gap.
    if (await cache.match(request)) {
      await cacheSpriteResponse(cache, { request, response }, maxEntries);
    }
  } else if (response && WITHDRAWN_SPRITE_STATUSES.has(response.status)) {
    await cache.delete(request);
  } else {
    await touchSprite(request, cache);
  }
};

/** Refreshes, evicts, or touches the cached copy of one sprite; concurrent calls share one run. */
const revalidateSprite = (
  request: Request,
  dependencies: SpriteRequestDependencies,
): Promise<void> => {
  const existing = spriteRevalidations.get(request.url);
  if (existing) {
    return existing;
  }
  const run = (async () => {
    try {
      await refreshSprite(request, dependencies);
    } finally {
      spriteRevalidations.delete(request.url);
    }
  })();
  spriteRevalidations.set(request.url, run);
  return run;
};

/** A sprite URL's `?g=` generation; URLs without one count as generation 0. */
const spriteGeneration = (url: string): number => {
  const generation = Number(new URL(url).searchParams.get("g") ?? 0);
  return Number.isFinite(generation) ? generation : 0;
};

export {
  cacheSpriteResponse,
  fetchSpriteRequest,
  MAX_SPRITE_ENTRIES,
  SPRITE_CACHED_AT_HEADER,
  SPRITE_REVALIDATE_AFTER_MS,
};
