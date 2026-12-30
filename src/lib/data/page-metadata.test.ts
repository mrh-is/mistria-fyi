import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { CATEGORY_KEYS } from "#lib/engine/categories.js";

import { _pageEntries, GET as getSitemap } from "../../routes/sitemap.xml/+server.js";
import { localizeUrl } from "../i18n/locale-path.js";
import { LOCALE_CODES as locales } from "../types/locale.js";
import { categoryKeyForPathname } from "./categories.js";
import { SITE_NAME, SITE_ORIGIN, errorPageMetadata, pageMetadata } from "./page-metadata.js";
import type { PageMetadata } from "./page-metadata.js";

/**
 * Runs every rendered page's `load()` as the base locale would render it, with the minimal event
 * the loads read: the destination URL and the root layout's resolved locale.
 */
const pageMetadataEntries = async () => {
  const pageEntries = await _pageEntries();
  return Promise.all(
    pageEntries.map(async (entry) => {
      const data = (await entry.pageModule.load({
        parent: () => Promise.resolve({ locale: "en" }),
        url: new URL(entry.path ? `/en/${entry.path}` : "/en", SITE_ORIGIN),
      } as never)) as { metadata: PageMetadata };
      return { metadata: data.metadata, pageModule: entry.pageModule, path: entry.path };
    }),
  );
};

const hasSearchText = ({ metadata }: { metadata: PageMetadata }): boolean =>
  Boolean(metadata.description && metadata.title);

const hasUnduplicatedSiteName = (title: string): boolean =>
  title === SITE_NAME || !title.includes(SITE_NAME);

const expectedAccent = (path: string): string => {
  const categoryKey = categoryKeyForPathname(`/${path}`);
  return categoryKey ? `var(--color-category-${categoryKey})` : "var(--color-home-accent)";
};

const loadToolbarLookup = async () => {
  const entries = await pageMetadataEntries();
  const toolbarFor = (path: string) =>
    entries.find((entry) => entry.path === path)?.metadata.toolbar;
  return toolbarFor;
};

describe("page metadata", () => {
  it("is provided by every rendered page", async () => {
    const entries = await pageMetadataEntries();

    expect(entries).not.toHaveLength(0);
    expect(entries.every((value) => hasSearchText(value))).toBe(true);
    expect(entries.some(({ path }) => path === "villagers")).toBe(true);
  });

  it("gives every page distinct, meaningful search text and a canonical URL", async () => {
    const entries = await pageMetadataEntries();
    const metadata = entries.map((entry) => entry.metadata);

    expect(new Set(metadata.map(({ title }) => title))).toHaveLength(metadata.length);
    expect(new Set(metadata.map(({ description }) => description))).toHaveLength(metadata.length);
    expect(new Set(entries.map(({ path }) => path))).toHaveLength(entries.length);

    for (const entry of entries) {
      expect(new URL(entry.path, SITE_ORIGIN).origin).toBe(SITE_ORIGIN);
      expect(hasUnduplicatedSiteName(entry.metadata.title)).toBe(true);
    }

    for (const entry of entries.filter(({ metadata: { robots } }) => robots === undefined)) {
      expect(entry.metadata.description).toContain("Fields of Mistria");
    }
  });

  it("resolves toolbar and accent defaults so consumers never see an absent field", () => {
    const base = { description: "A page.", title: "Page" };

    expect(pageMetadata(base)).toStrictEqual({
      ...base,
      accent: "var(--color-home-accent)",
      toolbar: { clock: false, filter: false, search: false },
    });
    expect(pageMetadata({ ...base, toolbar: { search: true } }).toolbar).toStrictEqual({
      clock: false,
      filter: false,
      search: true,
    });
    expect(pageMetadata({ ...base, toolbar: "hidden" }).toolbar).toBe("hidden");
    expect(pageMetadata({ ...base, accent: "var(--color-category-mines)" }).accent).toBe(
      "var(--color-category-mines)",
    );
  });

  it("colors category pages with their own accent and everything else with the home accent", async () => {
    const entries = await pageMetadataEntries();

    for (const { metadata, path } of entries) {
      expect(metadata.accent).toBe(expectedAccent(path));
    }
  });

  it("offers search on every tracker page", async () => {
    const entries = await pageMetadataEntries();
    const trackerPaths = ["", "everything", ...CATEGORY_KEYS];

    for (const path of trackerPaths) {
      const toolbar = entries.find((entry) => entry.path === path)?.metadata.toolbar;

      expect([path, toolbar?.search]).toStrictEqual([path, true]);
    }
  });

  it("hides the toolbar on utility pages", async () => {
    const toolbarFor = await loadToolbarLookup();

    expect(toolbarFor("about")).toBe("hidden");
    expect(toolbarFor("data")).toBe("hidden");
  });

  it("keeps the toolbar on tracker pages", async () => {
    const toolbarFor = await loadToolbarLookup();

    expect(toolbarFor("")).toStrictEqual({ clock: true, filter: false, search: true });
    expect(toolbarFor("mines")).toStrictEqual({ clock: true, filter: true, search: true });
    expect(toolbarFor("skills")).toStrictEqual({ clock: false, filter: false, search: true });
  });

  it("resolves toolbar defaults for errors", () => {
    expect(errorPageMetadata(404, "en").toolbar).toStrictEqual({
      clock: false,
      filter: false,
      search: false,
    });
  });

  it("declares each page's robots directive statically, where the sitemap reads it", async () => {
    for (const { metadata, pageModule } of await pageMetadataEntries()) {
      const { _robots: robots } = pageModule;

      expect(robots).toBe(metadata.robots);
    }
  });

  it("keeps utility, development, and error pages out of search results", async () => {
    const entries = await pageMetadataEntries();

    expect(entries.find(({ path }) => path === "data")?.metadata.robots).toBe("noindex, follow");
    expect(entries.find(({ path }) => path === "dev/icons")?.metadata.robots).toBe(
      "noindex, nofollow",
    );
    expect(errorPageMetadata(404, "en")).toMatchObject({
      robots: "noindex, nofollow",
      title: "404",
    });
  });
});

describe("localized metadata", () => {
  it("renders home & Everything metadata in the page's locale", async () => {
    const [{ load: loadHome }, { load: loadAll }] = await Promise.all([
      import("../../routes/+page.js"),
      import("../../routes/everything/+page.js"),
    ]);
    const event = { parent: () => Promise.resolve({ locale: "ja" }) };
    const home = (await loadHome({
      ...event,
      url: new URL("/ja", SITE_ORIGIN),
    } as never)) as { metadata: PageMetadata };
    const all = (await loadAll({
      ...event,
      url: new URL("/ja/everything", SITE_ORIGIN),
    } as never)) as { metadata: PageMetadata };

    expect(home.metadata.title).toBe(SITE_NAME);
    expect(home.metadata.description).toContain("Fields of Mistria");
    expect(home.metadata.description).not.toMatch(/Track museum/u);
    expect(all.metadata.title).not.toBe("Checklist of everything");
    expect(all.metadata.description).not.toMatch(/View & track/u);
  });

  it("renders error metadata in the page's locale", () => {
    expect(errorPageMetadata(404, "ja").description).not.toMatch(/could not be found/u);
  });
});

describe("crawler files", () => {
  it("generates the sitemap from indexable page metadata, one locale-prefixed URL per locale", async () => {
    const entries = await pageMetadataEntries();
    const sitemapResponse = await getSitemap();
    const sitemap = await sitemapResponse.text();
    const locations = [...sitemap.matchAll(/<loc>(?<url>.*?)<\/loc>/gu)].map((match) => match[1]);
    const expected = entries
      .filter(({ metadata }) => metadata.robots === undefined)
      .flatMap(({ path }) =>
        locales.map((locale) => localizeUrl(new URL(path, SITE_ORIGIN), locale).href),
      );

    expect(locations).toStrictEqual(expected);
    expect(locations).not.toContain(new URL("/data", SITE_ORIGIN).href);
    expect(locations.some((loc) => loc.includes("[locale]"))).toBe(false);
  });

  it("cross-links every locale's sitemap entry to every other locale via hreflang", async () => {
    const sitemapResponse = await getSitemap();
    const sitemap = await sitemapResponse.text();

    expect(sitemap).toContain(
      `<xhtml:link rel="alternate" hreflang="ja" href="${localizeUrl(new URL("/almanac", SITE_ORIGIN), "ja").href}" />`,
    );
    expect(sitemap).toContain(
      `<xhtml:link rel="alternate" hreflang="en" href="${localizeUrl(new URL("/almanac", SITE_ORIGIN), "en").href}" />`,
    );
    expect(sitemap).toContain(
      `<xhtml:link rel="alternate" hreflang="x-default" href="${SITE_ORIGIN}/almanac" />`,
    );
    expect(sitemap).toContain(
      `<xhtml:link rel="alternate" hreflang="x-default" href="${SITE_ORIGIN}/" />`,
    );
  });

  it("keeps every page crawlable", () => {
    const robots = readFileSync(resolve(import.meta.dirname, "../../../static/robots.txt"), "utf8");

    expect(robots).toContain("User-agent: *\nAllow: /");
    expect(robots).toContain("Sitemap: https://mistria.fyi/sitemap.xml");
  });
});
