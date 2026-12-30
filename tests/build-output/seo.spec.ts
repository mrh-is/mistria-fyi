import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { Window } from "happy-dom";
import { preview } from "vite";
import type { PreviewServer } from "vite";

import { SITE_NAME, SITE_ORIGIN } from "../../src/lib/data/page-metadata.js";
import { renderBarePathStub } from "../../src/lib/i18n/bare-path-stub.js";
import { LOCALE_CODES } from "../../src/lib/types/locale.js";

const HOME_PATH_PATTERN = new RegExp(`^/(?:${LOCALE_CODES.join("|")})$`, "u");

const sitemapLocale = (path: string): string | undefined =>
  LOCALE_CODES.find((locale) => path === `/${locale}` || path.startsWith(`/${locale}/`));

const checkPageTitle = (document: Window["document"], path: string): void => {
  const { title } = document;
  if (HOME_PATH_PATTERN.test(path)) {
    assert.equal(title, SITE_NAME, path);
  } else {
    assert.match(title, new RegExp(` — ${SITE_NAME}$`, "u"), path);
  }
  assert.doesNotMatch(title, /tracker/iu, path);
};

const readSingleMetadata = (document: Window["document"], path: string) => {
  const metadata = (selector: string, attribute = "content"): string => {
    const elements = document.head.querySelectorAll(selector);
    assert.equal(elements.length, 1, `${path}: ${selector}`);
    const value = elements[0].getAttribute(attribute);
    assert.ok(value !== null, `${path}: ${selector} ${attribute}`);
    return value;
  };
  return metadata;
};

type MetadataReader = ReturnType<typeof readSingleMetadata>;

const checkOpenGraph = (metadata: MetadataReader, path: string): string => {
  const canonicalUrl = new URL(path, SITE_ORIGIN).href;
  assert.match(metadata('meta[name="description"]'), /Fields of Mistria/u, path);
  assert.equal(metadata('link[rel="canonical"]', "href"), canonicalUrl, path);
  const expected = {
    "og:image": `${SITE_ORIGIN}/og-image.png`,
    "og:image:height": "630",
    "og:image:type": "image/png",
    "og:image:width": "1200",
    "og:url": canonicalUrl,
  };
  for (const [property, value] of Object.entries(expected)) {
    assert.equal(metadata(`meta[property="${property}"]`), value, `${path}: ${property}`);
  }
  return expected["og:image"];
};

const checkImageMetadata = (
  metadata: MetadataReader,
  { expectedImage, locale, path }: { expectedImage: string; locale: string; path: string },
): void => {
  const imageAlt = metadata('meta[property="og:image:alt"]');
  const englishImageAlt =
    "Mistria Field Guide showing an Everything progress stripe at 27% completion.";
  assert.match(imageAlt, /27/u, `${path}: og:image:alt`);
  if (locale === "en") {
    assert.equal(imageAlt, englishImageAlt, path);
  } else {
    assert.notEqual(imageAlt, englishImageAlt, path);
  }
  assert.equal(metadata('meta[name="twitter:image"]'), expectedImage, path);
  assert.equal(metadata('meta[name="twitter:image:alt"]'), imageAlt, path);
};

const checkIndexingAndLandmarks = (document: Window["document"], path: string): void => {
  assert.equal(document.head.querySelectorAll('meta[name="robots"]').length, 0, path);
  assert.equal(document.querySelectorAll('main, [role="main"]').length, 1, path);
  assert.equal(document.querySelectorAll('h1, [role="heading"][aria-level="1"]').length, 1, path);
};

const readSitemapPaths = async (origin: string): Promise<string[]> => {
  const response = await fetch(`${origin}/sitemap.xml`, {
    signal: AbortSignal.timeout(10_000),
  });
  assert.ok(response.ok);
  const sitemap = await response.text();
  const paths = [...sitemap.matchAll(/<loc>(?<url>.*?)<\/loc>/gu)].map(
    ([, location]) => new URL(location).pathname,
  );
  process.stderr.write(
    `[check:built] Checking metadata for ${String(paths.length)} sitemap pages\n`,
  );
  return paths;
};

const readPage = async (origin: string, path: string): Promise<Window> => {
  const response = await fetch(`${origin}${path}`, {
    headers: { accept: "text/html", "accept-language": "en-US" },
    signal: AbortSignal.timeout(10_000),
  });
  assert.ok(response.ok, `${path}: HTTP ${String(response.status)}`);
  const window = new Window({
    settings: {
      disableJavaScriptFileLoading: true,
      enableJavaScriptEvaluation: false,
    },
  });
  window.document.write(await response.text());
  return window;
};

const checkPageMetadata = async (origin: string, path: string, locale: string): Promise<void> => {
  const window = await readPage(origin, path);
  try {
    const { document } = window;
    checkPageTitle(document, path);
    const metadata = readSingleMetadata(document, path);
    const expectedImage = checkOpenGraph(metadata, path);
    checkImageMetadata(metadata, { expectedImage, locale, path });
    checkIndexingAndLandmarks(document, path);
  } finally {
    window.close();
  }
};

void describe("built search metadata", { concurrency: 4, timeout: 120_000 }, () => {
  const state: { origin: string; paths: string[]; server: PreviewServer | undefined } = {
    origin: "",
    paths: [],
    server: undefined,
  };

  // Node’s suite timeout does not bound hooks. Limit startup & teardown separately, and let
  // check:built’s --test-force-exit release handles left by a timed-out adapter operation.
  before(
    async () => {
      process.stderr.write("[check:built] Starting Vite preview & Cloudflare platform proxy\n");
      // An ephemeral port & a new preview keep this check tied to this checkout’s built output.
      state.server = await preview({ preview: { host: "127.0.0.1", open: false, port: 0 } });
      const address = state.server.httpServer.address();
      assert.ok(address !== null && typeof address !== "string");
      state.origin = `http://127.0.0.1:${String(address.port)}`;
      process.stderr.write(`[check:built] Preview listening at ${state.origin}; reading sitemap\n`);
      state.paths = await readSitemapPaths(state.origin);
    },
    { timeout: 30_000 },
  );

  after(
    async () => {
      if (state.server) {
        process.stderr.write("[check:built] Closing preview & Cloudflare platform proxy\n");
        await state.server.close();
        process.stderr.write("[check:built] Preview closed\n");
      }
    },
    { timeout: 10_000 },
  );

  void test("the former characters route is not redirected", async () => {
    const response = await fetch(`${state.origin}/characters`, {
      headers: { accept: "text/html", "accept-language": "en-US" },
      signal: AbortSignal.timeout(10_000),
    });
    assert.equal(response.status, 404);
    assert.match(new URL(response.url).pathname, /\/characters$/u);
  });

  void test("every sitemap page is locale-prefixed", () => {
    assert.ok(state.paths.length > 0);
    assert.deepEqual(
      state.paths.filter((path) => sitemapLocale(path) === undefined),
      [],
    );
  });

  const registerLocaleTest = (locale: string): void => {
    void test(`every ${locale} sitemap page has server-rendered search metadata`, async () => {
      const localePaths = state.paths.filter((path) => sitemapLocale(path) === locale);
      assert.ok(localePaths.length > 0);
      for (const path of localePaths) {
        await checkPageMetadata(state.origin, path, locale);
      }
    });
  };

  LOCALE_CODES.forEach((entry) => {
    registerLocaleTest(entry);
  });

  void test("a bare path serves its locale-picking stub", async () => {
    for (const path of ["/", "/data"]) {
      const response = await fetch(`${state.origin}${path}`, {
        headers: { accept: "text/html" },
        redirect: "manual",
        signal: AbortSignal.timeout(10_000),
      });
      assert.equal(response.status, 200, path);
      assert.equal(await response.text(), renderBarePathStub(path), path);
    }
  });

  void test("Data management is rendered but excluded from indexing", async () => {
    const window = await readPage(state.origin, "/en/data");
    try {
      const { document } = window;
      assert.equal(document.title, `Data management — ${SITE_NAME}`);
      assert.equal(
        document.head.querySelector('meta[name="robots"]')?.getAttribute("content"),
        "noindex, follow",
      );
      assert.equal(document.querySelectorAll('main, [role="main"]').length, 1);
      assert.equal(document.querySelector("h1")?.textContent, "Data management");
    } finally {
      window.close();
    }
  });
});
