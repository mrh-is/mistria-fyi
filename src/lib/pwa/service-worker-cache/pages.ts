import { UNLOCALIZED_PATH_PREFIXES } from "#lib/i18n/locale-path.js";
import type { LocaleCode } from "#lib/types/locale.js";
import { LOCALE_CODES } from "#lib/types/locale.js";

type PageCache = Pick<Cache, "match" | "put">;

interface PageFetch {
  readonly base: string;
  readonly fetcher: (request: Request) => Promise<Response>;
}

/**
 * Caches the page at `path` unless it's cached already. A redirected or failed response isn't
 * stored, since WebKit refuses to render a redirected navigation from the cache. Resolves whether
 * the page is cached afterward.
 */
const cachePage = async (
  cache: PageCache,
  path: string,
  { base, fetcher }: PageFetch,
): Promise<boolean> => {
  const request = new Request(new URL(path, base));
  if (await cache.match(request)) {
    return true;
  }
  const response = await fetcher(request);
  if (!response.ok || response.redirected) {
    return false;
  }
  await cache.put(request, response);
  return true;
};

/**
 * Caches `locale`'s home page (`/en`), the page an offline launch at `start_url` opens, unless
 * it's cached already. Resolves whether the page is cached afterward.
 *
 * The installed app's first page load happens before the worker exists, and browsing after that
 * is client-side, so no page load passes through the worker to cache it. A version's install
 * precaches the pages of the locales known by then ({@link precachePages}); this caches the home
 * of one the player switches to afterward, ahead of that locale's other pages.
 */
const cacheLocaleHome = (
  cache: PageCache,
  locale: LocaleCode,
  pageFetch: PageFetch,
): Promise<boolean> => cachePage(cache, `/${locale}`, pageFetch);

/**
 * The pages kept for offline use: `/`, the manifest's `start_url`, whose stub picks a locale in the
 * browser, and every page of each known locale in `locales` among the build's `prerendered` paths
 * (`/en`, `/en/animals`, …). Browsing is client-side, so a page the player reached by tapping never
 * passed through the worker, yet an offline reload of it must still find it (#204). A prerendered
 * page embeds its build's version, so the copy fetched into a version's cache always matches that
 * cache's chunks. A development build prerenders nothing, which leaves its homes to
 * {@link cacheLocaleHome}.
 */
const offlinePagePaths = (
  locales: readonly string[],
  prerendered: ReadonlySet<string>,
): string[] => {
  const pages = [...new Set(locales)]
    .filter((locale) => LOCALE_CODES.some((code) => code === locale))
    .flatMap((locale) =>
      [...prerendered].filter((path) => path === `/${locale}` || path.startsWith(`/${locale}/`)),
    );
  return ["/", ...pages];
};

/**
 * Caches each of `paths` that isn't cached yet. Best-effort, like the locale chunks: a page that
 * fails (a dropped connection mid-install) doesn't fail the install, and the old version's cache
 * stays while it holds the only copy of the last-used home ({@link obsoleteCaches}). Resolves with
 * the paths still uncached.
 */
const precachePages = async (
  cache: PageCache,
  paths: readonly string[],
  pageFetch: PageFetch,
): Promise<string[]> => {
  const cached = await Promise.allSettled(paths.map((path) => cachePage(cache, path, pageFetch)));
  return paths.filter((_value, index) => {
    const result = cached[index];
    return result.status !== "fulfilled" || !result.value;
  });
};

/** A bare path under every locale, the last-used one first, with its query & then without. */
const localizedUrls = (url: URL, lastLocale: LocaleCode | undefined): Set<string> => {
  const locales = new Set([...(lastLocale ? [lastLocale] : []), ...LOCALE_CODES]);
  const rest = url.pathname === "/" ? "" : url.pathname;
  return new Set(
    [...locales].flatMap((locale) => [
      new URL(`/${locale}${rest}${url.search}`, url).href,
      new URL(`/${locale}${rest}`, url).href,
    ]),
  );
};

/** The locale a path is prefixed with, if any. */
const localeOfPath = (pathname: string): LocaleCode | undefined => {
  const [, segment] = pathname.split("/");
  return LOCALE_CODES.find((locale) => locale === segment);
};

/**
 * `/` or a locale's home page (`/en`), without a query: where an offline launch lands, even in a
 * development build, which prerenders nothing.
 */
const isLaunchPage = (url: URL): boolean =>
  url.search === "" &&
  (url.pathname === "/" || LOCALE_CODES.some((locale) => url.pathname === `/${locale}`));

/** One of `pagePaths`, without a query: the copy {@link precachePages} stores. */
const isPage = (url: URL, pagePaths: ReadonlySet<string>): boolean =>
  url.search === "" && pagePaths.has(url.pathname);

const isUnlocalizedPath = (pathname: string): boolean =>
  UNLOCALIZED_PATH_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );

export {
  cacheLocaleHome,
  isLaunchPage,
  isPage,
  isUnlocalizedPath,
  localeOfPath,
  localizedUrls,
  offlinePagePaths,
  precachePages,
};
