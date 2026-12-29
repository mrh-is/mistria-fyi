import type { Page } from "@playwright/test";

import { expect, test } from "../browser/test.js";
import {
  createStoredState,
  expectResolvedTheme,
  gotoApplication,
  gotoRenderedApplication,
  initializeApplication,
} from "./support/application-state.js";

const holdUnrelatedRequest = async (page: Page, requestGate: Promise<undefined>) => {
  await page.route("**/readiness-pending", async (route) => {
    await requestGate;
    await route.fulfill({ body: "done" });
  });
  await page.route("**/readiness-fixture", (route) =>
    route.fulfill({
      body: '<html><body><button>Ready</button><script>fetch("/readiness-pending")</script></body></html>',
      contentType: "text/html",
    }),
  );
};

const holdRenderingAssets = async (
  page: Page,
  requests: Set<string>,
  assetGate: Promise<undefined>,
) => {
  await page.route(/\/(?:fonts\/petrona-latin\.woff2|icon-192\.png)$/u, async (route) => {
    requests.add(route.request().resourceType());
    await assetGate;
    await route.continue();
  });
  await page.route("**/readiness-rendering", (route) =>
    route.fulfill({
      body: '<html data-hydrated="true"><style>@font-face{font-family:readiness;src:url(/fonts/petrona-latin.woff2)}body{font-family:readiness}</style><body>Ready<img src="/icon-192.png" width="192" height="192"></body></html>',
      contentType: "text/html",
    }),
  );
};
const releaseHydrationGate = async (page: Page) => {
  await page.evaluate(() => {
    document.documentElement.dataset.hydrated = "true";
  });
};

const verifyRenderedFontsAndImage = async (page: Page) => {
  expect(
    await page.getByRole("img").evaluate((image: HTMLImageElement) => image.naturalWidth),
  ).toBe(192);
  expect(await page.evaluate(() => document.fonts.status)).toBe("loaded");
};

const watchNavigation = (navigate: () => Promise<unknown>) => {
  const state = { ready: false };
  const navigation = (async () => {
    await navigate();
    state.ready = true;
  })();
  return { navigation, state };
};

const releaseAssetsAndVerifyRender = async ({
  navigation,
  page,
  releaseAssets,
  state,
}: {
  navigation: Promise<void>;
  page: Page;
  releaseAssets: (value: undefined) => void;
  state: { ready: boolean };
}): Promise<void> => {
  releaseAssets(undefined);
  await navigation;
  expect(state.ready).toBe(true);
  await verifyRenderedFontsAndImage(page);
};

test.describe("@readiness application readiness", () => {
  test("navigation waits for hydration without waiting for unrelated requests", async ({
    page,
  }) => {
    const { promise: requestGate, resolve: releaseRequest } = Promise.withResolvers<undefined>();
    await holdUnrelatedRequest(page, requestGate);

    const { navigation, state } = watchNavigation(() =>
      gotoApplication(page, "/readiness-fixture"),
    );
    try {
      await expect(page.getByRole("button", { name: "Ready" })).toBeVisible();
      expect(state.ready).toBe(false);
      await releaseHydrationGate(page);
      await expect.poll(() => state.ready, { timeout: 2000 }).toBe(true);
    } finally {
      releaseRequest(undefined);
      await navigation;
    }
  });

  test("rendering waits for fonts and images after hydration", async ({ page }) => {
    const { promise: assetGate, resolve: releaseAssets } = Promise.withResolvers<undefined>();
    const requests = new Set<string>();
    await holdRenderingAssets(page, requests, assetGate);

    const { navigation, state } = watchNavigation(() =>
      gotoRenderedApplication(page, "/readiness-rendering"),
    );
    try {
      await expect.poll(() => [...requests].toSorted()).toEqual(["font", "image"]);
      expect(state.ready).toBe(false);
      await releaseAssetsAndVerifyRender({
        navigation,
        page,
        releaseAssets,
        state,
      });
    } finally {
      releaseAssets(undefined);
    }
  });

  test("interactive readiness includes restored state and theme", async ({ page }) => {
    await initializeApplication(page, "dark", createStoredState({ showSpoilers: true }));
    await gotoApplication(page, "/almanac");
    await expectResolvedTheme(page, "dark");
    await page.getByRole("button", { name: /^Artifacts, 0 of \d+ completed/u }).click();
    await page.getByRole("button", { expanded: false, name: "Not now" }).first().click();
    await expect(page.getByRole("button", { name: /^Check /u }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Reveal spoiler" })).toHaveCount(0);
  });
});
