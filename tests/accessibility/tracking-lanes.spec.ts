import type { Locator, Page, TestInfo } from "@playwright/test";

import { PROGRESS_STORAGE_KEY } from "../../src/lib/stores/storage-keys.js";
import { THEME_STORAGE_KEY } from "../../src/lib/theme.js";
import { expect, test } from "../browser/test.js";
import {
  HYDRATED_SELECTOR,
  gotoApplication,
  waitForRendering,
} from "./support/application-state.js";
import { analyzeAccessibility } from "./support/axe.js";
import { useSmallAlmanac } from "./support/small-almanac.js";

const openHomeOnNewIPhone = async ({
  page,
  testInfo,
  theme,
  width,
}: {
  page: Page;
  testInfo: TestInfo;
  theme: "dark" | "light";
  width: 1280 | 390;
}) => {
  await useSmallAlmanac(page);
  await page.setViewportSize({ height: 844, width });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(
    ({ preference, themeKey }) => {
      localStorage.setItem(themeKey, preference);
      Object.defineProperty(navigator, "userAgent", {
        configurable: true,
        value: "iPhone Safari",
      });
      Object.defineProperty(navigator, "maxTouchPoints", { configurable: true, value: 5 });
      Object.defineProperty(navigator, "storage", {
        configurable: true,
        value: { persist: () => Promise.resolve(false) },
      });
    },
    { preference: theme, themeKey: THEME_STORAGE_KEY },
  );
  await gotoApplication(page, "/");
  await expect(page.getByRole("link", { exact: true, name: "Load a save" })).toBeVisible();
  await waitForRendering(page);
  await page.screenshot({ path: testInfo.outputPath(`home-${width}.png`) });
  return errors;
};

const visitArtifacts = async (page: Page, width: 1280 | 390) => {
  await gotoApplication(page, "/almanac");
  const artifacts = page.getByRole("region", { exact: true, name: "Artifacts" });
  // A phone opens the Almanac on its list of sections; a tap opens one in place.
  const openArtifacts = async () => {
    if (width < 768) {
      const head = artifacts.getByRole("button", { exact: true, name: "Artifacts" });
      // A reload restores the reading position, which can open the section before this does.
      await expect(async () => {
        if ((await head.getAttribute("aria-expanded")) === "false") {
          await head.click();
        }
        await expect(head).toHaveAttribute("aria-expanded", "true", { timeout: 1000 });
      }).toPass();
    }
  };
  await openArtifacts();
  return { artifacts, openArtifacts };
};

const checkFirstArtifact = async ({
  artifacts,
  page,
  testInfo,
  theme,
  width,
}: {
  artifacts: Locator;
  page: Page;
  testInfo: TestInfo;
  theme: "dark" | "light";
  width: 1280 | 390;
}) => {
  const first = artifacts.getByRole("button", { name: /^Check (?!spoilered item)/u }).first();
  const name = await first.getAttribute("aria-label");
  expect(name).toBeTruthy();
  await first.click();
  const chooser = page.getByRole("dialog", { name: "How do you wanna track your farm?" });
  await expect(chooser).toBeVisible();
  await analyzeAccessibility(
    page,
    { route: "/almanac", state: "lane-choice", theme },
    { testInfo },
  );
  await waitForRendering(page);
  await page.screenshot({ path: testInfo.outputPath(`chooser-${width}.png`) });
  return { chooser, first, name };
};

const chooseTrackingByHand = async ({
  chooser,
  page,
  testInfo,
  theme,
  width,
}: {
  chooser: Locator;
  page: Page;
  testInfo: TestInfo;
  theme: "dark" | "light";
  width: 1280 | 390;
}) => {
  await chooser.getByRole("button", { name: /I’ll track it all by hand/u }).click();
  const install = page.getByRole("dialog", { name: "Let’s keep your progress safe" });
  await expect(install).toBeVisible();
  await analyzeAccessibility(
    page,
    { route: "/almanac", state: "install-guidance", theme },
    { testInfo },
  );
  await waitForRendering(page);
  await page.screenshot({ path: testInfo.outputPath(`install-${width}.png`) });
  return install;
};

for (const [theme, width] of [
  ["light", 1280],
  ["dark", 390],
] as const) {
  test(`${theme} first check-off requires a lane and offers a safe installation transfer`, async ({
    page,
  }, testInfo) => {
    const errors = await openHomeOnNewIPhone({ page, testInfo, theme, width });

    const { artifacts, openArtifacts } = await visitArtifacts(page, width);

    const { chooser, first, name } = await checkFirstArtifact({
      artifacts,
      page,
      testInfo,
      theme,
      width,
    });

    await test.step("close the choice, then check again", async () => {
      await chooser.getByRole("button", { exact: true, name: "Close" }).click();
      await expect(chooser).toBeHidden();
      await expect(page.getByRole("button", { exact: true, name: name ?? "" })).toBeVisible();
      await first.click();
    });

    const install = await chooseTrackingByHand({ chooser, page, testInfo, theme, width });

    await test.step("export a backup & dismiss the guidance", async () => {
      const download = page.waitForEvent("download");
      await install.getByRole("button", { name: "Export backup" }).click();
      const downloaded = await download;
      expect(downloaded.suggestedFilename()).toMatch(/^mistria-field-guide-backup-/u);
      await install.getByRole("button", { name: "I’ve installed it" }).click();
      await expect(install).toBeHidden();
    });

    await test.step("keep the choice & the check after a reload", async () => {
      await expect
        .poll(() =>
          page.evaluate((key) => {
            const stored = JSON.parse(localStorage.getItem(key) ?? "null") as {
              local?: { reminders?: { install?: { dismissed?: boolean } }; trackingLane?: string };
              progress?: {
                almanac?: string[];
                provenance?: Record<string, { source: string }>;
              };
            } | null;
            return {
              dismissed: stored?.local?.reminders?.install?.dismissed,
              lane: stored?.local?.trackingLane,
              manualChecks:
                stored?.progress?.almanac?.filter(
                  (id) => stored.progress?.provenance?.[`almanac/${id}`]?.source === "manual",
                ).length ?? 0,
            };
          }, PROGRESS_STORAGE_KEY),
        )
        .toMatchObject({ dismissed: true, lane: "manual", manualChecks: 1 });
      await page.reload({ waitUntil: "domcontentloaded" });
      // A click before hydration is dropped (#330), so wait for the client like gotoApplication does.
      await page.locator(HYDRATED_SELECTOR).waitFor({ state: "attached" });
      await openArtifacts();
      await artifacts.getByText("Completed", { exact: true }).click();
      await expect(
        artifacts.getByRole("button", { exact: true, name: `Uncheck ${name?.slice(6) ?? ""}` }),
      ).toBeVisible();
      await waitForRendering(page);
      await expect(install).toBeHidden();
    });

    expect(errors).toEqual([]);
  });

  test(`${theme} sync setup can choose tracking by hand`, async ({ page }, testInfo) => {
    await page.setViewportSize({ height: 844, width });
    await page.addInitScript(
      ({ key, value }) => {
        localStorage.setItem(key, value);
      },
      { key: THEME_STORAGE_KEY, value: theme },
    );
    await gotoApplication(page, "/sync");
    await waitForRendering(page);
    await page.screenshot({ path: testInfo.outputPath(`sync-${width}.png`) });
    await page.getByRole("button", { name: /track.*by hand/iu }).click();
    await expect(page).toHaveURL(/\/en\/?$/u);
    await expect(page.getByRole("link", { exact: true, name: "Load a save" })).toBeHidden();
  });
}
