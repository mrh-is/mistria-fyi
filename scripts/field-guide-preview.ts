import "#scripts/lib/require-pinned-node";
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";

import { chromium } from "@playwright/test";
import type { Browser, Page } from "@playwright/test";

import { PROGRESS_STORAGE_KEY } from "#lib/stores/storage-keys.js";

import {
  HYDRATED_SELECTOR,
  waitForRendering,
} from "../tests/accessibility/support/application-state.js";

const PRESETS = ["day-one", "mid-game", "late-game"] as const;
type Preset = (typeof PRESETS)[number];

const previewUrl = (value: string): URL => {
  const url = new URL(value);
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  const branchPreview =
    url.hostname === "next.mistria.fyi" ||
    /^[a-z\d-]+\.mistria-fyi\.pages\.dev$/u.test(url.hostname) ||
    /^[a-z\d-]+-mistria-fyi\.michael-helmbrecht\.workers\.dev$/u.test(url.hostname);
  const allowed =
    (loopback && (url.protocol === "http:" || url.protocol === "https:")) ||
    (branchPreview && url.protocol === "https:" && url.port === "");
  if (!allowed || url.username || url.password) {
    throw new Error("Use a local dev URL or a Mistria branch preview URL.");
  }
  return url;
};

const USAGE =
  "Usage: pnpm exec tsx scripts/field-guide-preview.ts <day-one|mid-game|late-game> <url> [--screenshot <path>]";
const SETUP_TIMEOUT_MS = 30_000;

interface PreviewOptions {
  readonly preset: Preset;
  readonly screenshot?: string;
  readonly url: URL;
}

const readOptions = (): PreviewOptions => {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { screenshot: { type: "string" } },
  });
  const [name, target] = positionals;
  const preset = PRESETS.find((candidate) => candidate === name);
  if (positionals.length !== 2 || preset === undefined) {
    throw new Error(USAGE);
  }
  return { preset, screenshot: values.screenshot, url: previewUrl(target) };
};

const readProgress = async (preset: Preset): Promise<string> => {
  const file = new URL("fixtures/field-guide-progress.json", import.meta.url);
  const fixtures: unknown = JSON.parse(await readFile(file, "utf8"));
  if (typeof fixtures !== "object" || fixtures === null || !(preset in fixtures)) {
    throw new Error(`Missing field guide progress export: ${preset}`);
  }
  return JSON.stringify(Object.entries(fixtures).find(([key]) => key === preset)?.[1]);
};

/** Opens the page with the progress already stored, as it would be for a returning reader. */
const openPreview = async (
  browser: Pick<Browser, "newPage">,
  { preset, screenshot, url }: PreviewOptions,
): Promise<Page> => {
  const page = await browser.newPage({
    reducedMotion: "reduce",
    serviceWorkers: "block",
    // A screenshot needs a fixed size; a review window should resize like any browser.
    // oxlint-disable-next-line unicorn/no-null -- Playwright’s way to let the window set the size
    viewport: screenshot === undefined ? null : { height: 900, width: 1280 },
  });
  page.setDefaultTimeout(SETUP_TIMEOUT_MS);
  await page.addInitScript(
    ({ key, origin, serialized }) => {
      if (location.origin !== origin || globalThis.top !== globalThis.self) {
        return;
      }
      const marker = "mistria-fyi:preview-seeded";
      if (sessionStorage.getItem(marker) === null) {
        localStorage.setItem(key, serialized);
        sessionStorage.setItem(marker, "true");
      }
    },
    { key: PROGRESS_STORAGE_KEY, origin: url.origin, serialized: await readProgress(preset) },
  );
  const response = await page.goto(url.href, { waitUntil: "domcontentloaded" });
  if (response?.ok() !== true || new URL(page.url()).origin !== url.origin) {
    throw new Error(`The app did not load at ${url.href}`);
  }
  await page.locator(HYDRATED_SELECTOR).waitFor({ state: "attached" });
  await waitForRendering(page);
  return page;
};

const main = async (): Promise<void> => {
  const options = readOptions();
  const { preset, screenshot } = options;
  const browser = await chromium.launch({
    args: screenshot === undefined ? ["--window-size=1280,900"] : [],
    headless: screenshot !== undefined,
  });
  try {
    const page = await openPreview(browser, options);
    if (screenshot === undefined) {
      console.log(`Loaded ${preset}. Close the browser tab when you’re done.`);
      await page.waitForEvent("close", { timeout: 0 });
    } else {
      await page.screenshot({ path: screenshot });
    }
  } finally {
    await browser.close();
  }
};

if (import.meta.main) {
  await main();
}

export { previewUrl };
