import type { Path } from "$app/types";
import type { Load } from "@sveltejs/kit";

import { SITE_ORIGIN } from "#lib/data/page-metadata.js";
import type { RobotsDirective } from "#lib/data/page-metadata.js";
import { localizeUrl } from "#lib/i18n/locale-path.js";
import { LOCALE_CODES } from "#lib/types/locale.js";

const prerender = true;

/**
 * What the sitemap reads from each `+page.ts`. It doesn't run `load()`, which needs a real request
 * to resolve the locale & name chunks; a page that opts out of indexing says so with a static
 * `_robots` export instead (SvelteKit reserves unprefixed `+page.ts` exports).
 */
interface PageModule {
  readonly _robots?: RobotsDirective;
  readonly load: Load;
}

const pageComponents = import.meta.glob("/src/routes/**/+page.svelte");
// Lazy on purpose: an eager glob makes the bundler re-export each `+page.ts` as a namespace object
// under a minified name, which SvelteKit rejects as an invalid page export.
const pageModules: Partial<Record<string, () => Promise<PageModule>>> =
  import.meta.glob<PageModule>("/src/routes/**/+page.ts");

/** Every rendered page's route path and `+page.ts` module, in glob order. */
const _pageEntries = (): Promise<{ modulePath: string; pageModule: PageModule; path: Path }[]> =>
  Promise.all(
    Object.keys(pageComponents).map(async (componentPath) => {
      const modulePath = componentPath.replace(/\.svelte$/u, ".ts");
      const importPageModule = pageModules[modulePath];

      if (!importPageModule) {
        throw new Error(`Page metadata load is missing for ${componentPath}`);
      }

      return {
        modulePath,
        pageModule: await importPageModule(),
        path: routePathForModule(modulePath),
      };
    }),
  );

const GET = async (): Promise<Response> => {
  const pageEntries = await _pageEntries();
  const urls = pageEntries
    .filter(({ pageModule }) => pageModule._robots === undefined)
    .flatMap(({ path }) => localizedUrlEntries(path))
    .join("\n");

  return new Response(
    `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${urls}
</urlset>
`,
    {
      headers: { "Content-Type": "application/xml" },
    },
  );
};

/**
 * One `<url>` entry per locale for `path`, each cross-linked to the other locales' URLs and to the
 * bare path as `x-default`.
 */
const localizedUrlEntries = (path: Path): string[] => {
  const canonicalUrl = new URL(path, SITE_ORIGIN);
  const hrefByLocale = new Map(
    LOCALE_CODES.map((locale) => [locale, localizeUrl(canonicalUrl, locale).href]),
  );
  const alternateLinks = [
    ...LOCALE_CODES.map(
      (locale) =>
        `    <xhtml:link rel="alternate" hreflang="${locale}" href="${hrefByLocale.get(locale)}" />`,
    ),
    // The bare path picks each visitor's locale, as `x-default` asks for.
    `    <xhtml:link rel="alternate" hreflang="x-default" href="${canonicalUrl.href}" />`,
  ].join("\n");

  return LOCALE_CODES.map(
    (locale) => `  <url>\n    <loc>${hrefByLocale.get(locale)}</loc>\n${alternateLinks}\n  </url>`,
  );
};

const routePathForModule = (modulePath: string): Path => {
  const routeSegments = modulePath
    .replace(/^\/src\/routes\/?/u, "")
    .replace(/(?:^|\/)\+page\.ts$/u, "")
    .split("/")
    .filter((segment) => segment !== "" && !(segment.startsWith("(") && segment.endsWith(")")));

  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the module path names a page in src/routes, which is what Path lists
  return routeSegments.join("/") as Path;
};

export { _pageEntries, GET, prerender };
