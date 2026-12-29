/// <reference types="node" />

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { gzipSync } from "node:zlib";

import { chromium, expect } from "@playwright/test";

const HTTP_OK = 200;

const [baselineOrigin, baselineClient, candidateOrigin, candidateClient] = process.argv.slice(2);
assert.ok(
  baselineOrigin && baselineClient && candidateOrigin && candidateClient,
  "Usage: compare-cold-app.js BASELINE_ORIGIN BASELINE_CLIENT CANDIDATE_ORIGIN CANDIDATE_CLIENT",
);

const routes = ["/es", "/es/almanac", "/es/data", "/es/about"];
const browser = await chromium.launch();

/**
 * Records the app scripts a page requests from its own origin.
 * @param {import("#lib/utils/mutable.js").Stateful<import("@playwright/test").Page>} page - The page to watch.
 * @param {string} origin - The preview server's origin.
 */
const watchScripts = (page, origin) => {
  /** @type {Set<string>} */
  const scripts = new Set();
  page.on("request", (request) => {
    const asset = new URL(request.url());
    if (
      asset.origin === origin &&
      asset.pathname.startsWith("/_app/immutable/") &&
      asset.pathname.endsWith(".js")
    ) {
      scripts.add(asset.pathname);
    }
  });
  return scripts;
};

/**
 * Records the uncaught errors on a page.
 * @param {import("#lib/utils/mutable.js").Stateful<import("@playwright/test").Page>} page - The page to watch.
 */
const watchErrors = (page) => {
  /** @type {string[]} */
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
};

/**
 * Adds up the emitted files' compressed sizes.
 * @param {string} clientDir - The emitted client files.
 * @param {ReadonlySet<string>} assets - The files' URL paths.
 */
const gzipBytes = async (clientDir, assets) => {
  const files = await Promise.all(
    [...assets].map((asset) => readFile(path.resolve(clientDir, `.${asset}`))),
  );
  return files.reduce((total, file) => total + gzipSync(file).length, 0);
};

/**
 * Loads a localized page & waits for hydration.
 * @param {import("#lib/utils/mutable.js").Stateful<import("@playwright/test").Page>} page - The page to load it in.
 * @param {string} href - The page's URL.
 */
const loadHydrated = async (page, href) => {
  const response = await page.goto(href, { waitUntil: "domcontentloaded" });
  assert.equal(response?.status(), HTTP_OK);
  await expect(page.locator("html")).toHaveAttribute("data-hydrated", "true");
  await expect(page.locator("html")).toHaveAttribute("lang", "es");
};

/**
 * Counts production app JS requested through hydration in a fresh browser context.
 * Compressed size is calculated from the emitted files so the preview server's compression is
 * independent of the result.
 * @param {string} origin - The preview server's origin.
 * @param {string} clientDir - The emitted client files.
 * @param {string} route - The path to open.
 */
const measure = async (origin, clientDir, route) => {
  const url = new URL(route, origin);
  const page = await browser.newPage({ reducedMotion: "reduce", serviceWorkers: "block" });
  const scripts = watchScripts(page, url.origin);
  const errors = watchErrors(page);
  try {
    await loadHydrated(page, url.href);
    assert.deepEqual(errors, []);
    assert.ok(scripts.size > 0);
    return { jsGzipBytes: await gzipBytes(clientDir, scripts), jsRequests: scripts.size };
  } finally {
    await page.close();
  }
};

try {
  const comparison = [];
  for (const route of routes) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- Isolate each cold page load from the other measurements.
    const baseline = await measure(baselineOrigin, baselineClient, route);
    // oxlint-disable-next-line eslint/no-await-in-loop -- Keep both builds on the same sequential browser schedule.
    const candidate = await measure(candidateOrigin, candidateClient, route);
    comparison.push({
      baseline,
      candidate,
      jsGzipDelta: candidate.jsGzipBytes - baseline.jsGzipBytes,
      route,
    });
  }
  process.stdout.write(`${JSON.stringify(comparison, undefined, 2)}\n`);
} finally {
  await browser.close();
}
