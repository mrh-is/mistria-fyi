/// <reference types="node" />

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { gzipSync } from "node:zlib";

import { chromium, expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import type { Stateful } from "#lib/utils/mutable.js";

import { builtLocaleChunks } from "../../scripts/built-locale-chunks.js";

const HTTP_OK = 200;

const [baselineOrigin, baselineClient, candidateOrigin, candidateClient, count = "7"] =
  process.argv.slice(2);
const trials = Number(count);
assert.ok(
  baselineOrigin &&
    baselineClient &&
    candidateOrigin &&
    candidateClient &&
    Number.isSafeInteger(trials) &&
    trials > 0,
  "Usage: compare-warm-app.ts BASELINE_ORIGIN BASELINE_CLIENT CANDIDATE_ORIGIN CANDIDATE_CLIENT [TRIALS]",
);

const baseline = { client: baselineClient, name: "Paraglide", origin: baselineOrigin };
const candidate = { client: candidateClient, name: "Wuchale", origin: candidateOrigin };
const builds = [baseline, candidate];
const browser = await chromium.launch();

/** Times one visit to the Almanac from the home page, then goes back. */
const measureAlmanac = async (page: Stateful<Page>) => {
  const almanac = page.locator('a[href="/en/almanac"]').first();
  const elapsed = await measureClick(almanac, "/en/almanac", "h1");
  await page.goBack();
  await expect(page).toHaveURL(/\/en$/u);
  return elapsed;
};

const measureSwitchToSpanish = async (page: Stateful<Page>) => {
  await page.getByRole("button", { name: "Quick settings" }).click();
  await page.getByRole("button", { name: "Choose language" }).click();
  const elapsed = await measureClick(
    page.getByRole("button", { name: /^Español/u }),
    "/es",
    '[aria-label="Ajustes rápidos"]',
  );
  await expect(page.locator("html")).toHaveAttribute("lang", "es");
  return elapsed;
};

const watchErrors = (page: Stateful<Page>): string[] => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
};

const measureWarm = async (
  build: Readonly<(typeof builds)[number]>,
  serviceWorkers: "allow" | "block",
) => {
  const page = await browser.newPage({ reducedMotion: "reduce", serviceWorkers });
  const errors = watchErrors(page);
  try {
    await loadHome(page, build.origin, "en");
    if (serviceWorkers === "allow") {
      await waitForOfflineAssets(page, localeAssets(build.client, "en"));
    }
    const times = {
      firstAlmanacMs: await measureAlmanac(page),
      revisitAlmanacMs: await measureAlmanac(page),
      switchToSpanishMs: await measureSwitchToSpanish(page),
    };
    assert.deepEqual(errors, []);
    return times;
  } finally {
    await page.context().close();
  }
};

/** Time from the DOM click to a rendered destination, using the browser clock. */
const measureClick = async (target: Stateful<Locator>, pathname: string, selector: string) =>
  target.evaluate(
    async (element: HTMLElement, destination) => {
      const isRendered = (): boolean =>
        location.pathname === destination.pathname &&
        (document.querySelector(destination.selector)?.getClientRects().length ?? 0) > 0;
      const start = performance.now();
      // Activate the control without hover preloading.
      element.click();
      do {
        if (performance.now() - start > destination.timeoutMs) {
          throw new Error(`Destination did not render: ${destination.pathname}`);
        }
        const frame = Promise.withResolvers<number>();
        requestAnimationFrame(frame.resolve);
        // oxlint-disable-next-line eslint/no-await-in-loop -- Sample after each animation frame.
        await frame.promise;
      } while (!isRendered());
      return performance.now() - start;
    },
    { pathname, selector, timeoutMs: 20_000 },
  );

const localeAssets = (client: string, locale: "en" | "es") => {
  const chunks = builtLocaleChunks(client)[locale];
  assert.ok(chunks.length > 0, `The worker has no ${locale} assets`);
  return chunks;
};

const waitForOfflineAssets = async (page: Stateful<Page>, assets: readonly string[]) => {
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), undefined, {
    timeout: 15_000,
  });
  await page.waitForFunction(
    async (paths) => {
      const responses = await Promise.all(paths.map((asset) => caches.match(asset)));
      return responses.every(Boolean);
    },
    assets,
    { timeout: 15_000 },
  );
};

const loadHome = async (page: Stateful<Page>, origin: string, locale: "en" | "es") => {
  const response = await page.goto(new URL(`/${locale}`, origin).href);
  assert.equal(response?.status(), HTTP_OK);
  await expect(page.locator("html")).toHaveAttribute("data-hydrated", "true");
};

const measureOfflineFill = async (build: Readonly<(typeof builds)[number]>) => {
  const assets = [
    ...new Set([...localeAssets(build.client, "en"), ...localeAssets(build.client, "es")]),
  ];
  const page = await browser.newPage({ reducedMotion: "reduce" });
  try {
    await loadHome(page, build.origin, "es");
    await waitForOfflineAssets(page, assets);
    const files = await Promise.all(
      assets.map((asset) => readFile(path.resolve(build.client, `.${asset}`))),
    );
    return {
      assets: files.length,
      build: build.name,
      gzipBytes: files.reduce((total, file) => total + gzipSync(file).length, 0),
    };
  } finally {
    await page.context().close();
  }
};

try {
  const offlineFill = await Promise.all(builds.map((build) => measureOfflineFill(build)));
  const samples = [];
  for (const serviceWorkers of ["block", "allow"] as const) {
    for (let trial = 0; trial < trials; trial += 1) {
      const order = trial % 2 === 0 ? builds : [candidate, baseline];
      for (const build of order) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- Alternate builds without competing browser work.
        const sample = await measureWarm(build, serviceWorkers);
        samples.push({ build: build.name, serviceWorkers, trial: trial + 1, ...sample });
      }
    }
  }
  process.stdout.write(`${JSON.stringify({ offlineFill, samples }, undefined, 2)}\n`);
} finally {
  await browser.close();
}
