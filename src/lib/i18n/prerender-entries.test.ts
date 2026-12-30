import { describe, expect, it } from "vitest";

import { LOCALE_CODES } from "#lib/types/locale.js";

import { localizePath } from "./locale-path.js";
import { PRERENDERED_ROUTES, PRERENDER_ENTRIES } from "./prerender-entries.js";

/** Every page route on disk as its unprefixed path (`""` for the home page), groups dropped. */
const pageRoutes = (): string[] =>
  Object.keys(import.meta.glob("/src/routes/**/+page.svelte")).map((file) =>
    file
      .replace(/^\/src\/routes/u, "")
      .replace(/\/\+page\.svelte$/u, "")
      .replaceAll(/\/\([^)]+\)/gu, ""),
  );

const isPublicRoute = (route: string): boolean => route !== "/dev" && !route.startsWith("/dev/");
const unprefixedPath = (route: string): string => route || "/";

describe("prerender entries", () => {
  it("prerenders every page route except the development-only tools", () => {
    expect([...PRERENDERED_ROUTES].toSorted()).toStrictEqual(
      pageRoutes()
        .filter((value) => isPublicRoute(value))
        .toSorted(),
    );
  });

  it("lists every prerendered route at its prefixed path in every locale", () => {
    const localized = LOCALE_CODES.flatMap((locale) =>
      PRERENDERED_ROUTES.map((route) => localizePath(unprefixedPath(route), locale)),
    );

    expect(PRERENDER_ENTRIES.filter((entry) => entry !== "/sitemap.xml").toSorted()).toStrictEqual(
      localized.toSorted(),
    );
  });

  it("never lists an unprefixed page, which would prerender a locale redirect", () => {
    for (const route of PRERENDERED_ROUTES) {
      expect(PRERENDER_ENTRIES).not.toContain(unprefixedPath(route));
    }
  });

  it("keeps the sitemap, which is prerendered outside the locale prefixes", () => {
    expect(PRERENDER_ENTRIES).toContain("/sitemap.xml");
  });
});
