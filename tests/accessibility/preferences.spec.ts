import type { Locator, Page } from "@playwright/test";

import { expect, test } from "../browser/test.js";
import {
  createStoredState,
  gotoApplication,
  initializeApplication,
  waitForRendering,
} from "./support/application-state.js";
import type { Box } from "./support/boxes.js";
import { pixels, requireBox } from "./support/boxes.js";
import { openFeedbackValidation, openVisibilityPanel } from "./support/scenarios.js";
import { critical } from "./support/tags.js";

test.describe("browser accessibility preferences: languages", () => {
  test("a locale switch updates the mounted toolbar", async ({ page }) => {
    await gotoApplication(page, "/");
    const settings = page.getByRole("button", { name: "Quick settings" });
    await settings.evaluate((element) => {
      element.dataset.localeSwitchProbe = "mounted";
    });
    await settings.click();
    await page.getByRole("button", { name: "Choose language" }).click();
    await page.getByRole("button", { name: /^Español/u }).click();

    await expect(page).toHaveURL(/\/es$/u);
    await expect(
      page.getByRole("button", { exact: true, name: "Ajustes rápidos" }),
    ).toHaveAttribute("data-locale-switch-probe", "mounted");
  });

  test("a locale switch preserves the Everything place link", async ({ page }) => {
    // Skip the book-turn snapshot of the full ledger. This case checks the link and open place.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await initializeApplication(page, "light", createStoredState());
    const placeAnchor = "#store-balor";
    await gotoApplication(page, `/en/everything?group=source${placeAnchor}`);

    await test.step("choose French", async () => {
      // oxlint-disable-next-line playwright/no-raw-locators -- The desktop rail tools have no landmark.
      const rail = page.locator(".book__rail-tools");
      await rail.getByRole("button", { name: "Quick settings" }).click();
      const settings = page.getByRole("dialog", { name: "Quick settings" });
      await settings.getByRole("button", { name: "Choose language" }).click();
      await settings
        .getByRole("group", { name: "Languages" })
        .getByRole("button", { name: /^Français/u })
        .click();
    });

    await expect(page).toHaveURL(
      (url) => url.pathname + url.search + url.hash === `/fr/everything?group=source${placeAnchor}`,
    );
    const place = page.locator(placeAnchor);
    await expect(
      place.getByRole("button", { exact: true, name: "Chariot de Balor" }),
    ).toHaveAttribute("aria-expanded", "true");
  });

  test("a locale switch preserves the Almanac anchor", async ({ page }) => {
    await gotoApplication(page, "/en/almanac#furniture");
    await page.getByRole("button", { name: "Quick settings" }).click();
    await page.getByRole("button", { name: "Choose language" }).click();
    await page.getByRole("button", { name: /^Français/u }).click();

    await expect(page).toHaveURL(/\/fr\/almanac#furniture$/u);
    await expect(page.getByRole("link", { name: /^Mobilier/u })).toBeVisible();
  });
});

const openQuickSettings = async (page: Page) => {
  await page.getByRole("button", { name: "Quick settings" }).click();
  const settings = page.getByRole("dialog", { name: "Quick settings" });
  const themeOption = settings.getByRole("radio", { name: "Auto" });
  await waitForRendering(page);
  const before = await requireBox(themeOption);
  return { before, settings, themeOption };
};

const hoverInactiveTheme = async (before: Box, themeOption: Locator) => {
  await themeOption.hover();
  await expect(themeOption).toHaveCSS("outline-style", "solid");
  await expect(themeOption).toHaveCSS("outline-width", "2px");
  await expect(themeOption).toHaveCSS("outline-offset", "-2px");
  await expect(themeOption).toHaveAttribute("aria-checked", "false");
  expect(await requireBox(themeOption)).toEqual(before);
  const color = await themeOption.evaluate((option) => getComputedStyle(option).outlineColor);
  return color;
};

const openClock = async (page: Page, settings: Locator) => {
  await settings.getByRole("button", { name: "Close Quick settings" }).click();

  await page.getByRole("button", { name: /^Season & weather/u }).click();
  const clock = page.getByRole("dialog", { name: "Season & weather" });
  return clock;
};

const focusCompletionControl = async (page: Page) => {
  await waitForRendering(page);
  await page.keyboard.press("Tab");
  const artifacts = page.getByRole("region", { exact: true, name: "Artifacts" });
  const completion = artifacts.getByRole("button", { name: /^Check /u }).first();
  await completion.focus();
  await expect(completion).toBeFocused();
  return completion;
};

test.describe("browser accessibility preferences: themes, motion, & contrast", () => {
  for (const theme of ["light", "dark"] as const) {
    test(`theme, season, and weather share an inset hover outline in ${theme} mode`, async ({
      page,
    }) => {
      await initializeApplication(page, theme);
      await gotoApplication(page, "/");

      const { before, settings, themeOption } = await openQuickSettings(page);

      const color = await hoverInactiveTheme(before, themeOption);

      await test.step("move theme focus with End", async () => {
        await page.mouse.move(0, 0);
        await expect(themeOption).toHaveCSS("outline-style", "none");
        const selectedTheme = settings.getByRole("radio", {
          name: theme === "light" ? "Light" : "Dark",
        });
        await selectedTheme.focus();
        await selectedTheme.press("End");
        await expect(themeOption).toBeFocused();
        await expect(themeOption).toHaveCSS("outline-offset", "-2px");
        await expect(selectedTheme).toHaveAttribute("aria-checked", "true");
      });

      const clock = await openClock(page, settings);

      await test.step("hover the clock’s options", async () => {
        for (const name of ["Summer", "Rain"]) {
          const option = clock.getByRole("radio", { name });
          await option.hover();
          await expect(option).toHaveCSS("outline-style", "solid");
          await expect(option).toHaveCSS("outline-offset", "-2px");
          await expect(option).toHaveCSS("outline-color", color);
          await expect(option).toHaveAttribute("aria-checked", "false");
        }
        await page.mouse.move(0, 0);
      });

      await test.step("choose a season with the keyboard", async () => {
        const spring = clock.getByRole("radio", { name: "Spring" });
        await spring.focus();
        await spring.press("ArrowRight");
        const summer = clock.getByRole("radio", { name: "Summer" });
        await expect(summer).toBeFocused();
        await expect(summer).toHaveAttribute("aria-checked", "true");
        await expect(summer).toHaveCSS("outline-color", color);
        await expect(
          clock.getByRole("radiogroup", { name: "Weather" }).getByRole("radio"),
        ).toHaveCount(3);
        await summer.press("Home");
        await expect(spring).toHaveAttribute("aria-checked", "true");
      });
    });
  }

  test(
    "reduced motion removes non-essential animation but preserves feedback",
    critical,
    async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await initializeApplication(page, "light");
      await gotoApplication(page, "/almanac");
      await openVisibilityPanel(page);

      await test.step("shorten every running animation", async () => {
        // Inspect durations before settling: waiting first would conceal a full-duration regression.
        const finiteDurations = await page.evaluate(() =>
          document.getAnimations().flatMap((animation) => {
            const timing = animation.effect?.getComputedTiming();
            return timing?.iterations === Infinity ? [] : [timing?.activeDuration];
          }),
        );
        // The reduced-motion stylesheet uses a 0.01 ms duration, rather than zero, to retain events.
        expect(
          finiteDurations.every((duration) => typeof duration === "number" && duration <= 0.01),
        ).toBe(true);
      });

      await waitForRendering(page);

      await test.step("leave no animation running", async () => {
        const activeFiniteAnimations = await page.evaluate(() =>
          document.getAnimations().flatMap((animation) => {
            const timing = animation.effect?.getComputedTiming();
            if (timing?.iterations === Infinity || timing?.activeDuration === 0) {
              return [];
            }
            const target =
              animation.effect instanceof KeyframeEffect ? animation.effect.target : undefined;
            return [
              {
                activeDuration: timing?.activeDuration,
                target: target instanceof Element ? target.outerHTML.slice(0, 200) : undefined,
              },
            ];
          }),
        );
        expect(activeFiniteAnimations).toEqual([]);
      });

      await gotoApplication(page, "/");
      await openFeedbackValidation(page);
      await expect(page.getByRole("alert")).toHaveText("What did you wanna say?");
    },
  );

  test("forced colors retain focus and state boundaries", critical, async ({ page }) => {
    await page.emulateMedia({ forcedColors: "active" });
    await initializeApplication(page, "light", createStoredState());
    await gotoApplication(page, "/almanac");

    const completion = await focusCompletionControl(page);

    expect(await page.evaluate(() => matchMedia("(forced-colors: active)").matches)).toBe(true);
    const focusStyle = await completion.evaluate((element) => {
      const style = getComputedStyle(element);
      return { outlineStyle: style.outlineStyle, outlineWidth: style.outlineWidth };
    });
    expect(focusStyle.outlineStyle).not.toBe("none");
    expect(pixels(focusStyle.outlineWidth)).toBeGreaterThan(0);

    await completion.press("Space");
    await expect(page.getByRole("button", { exact: true, name: "Undo" })).toBeVisible();
  });
});
