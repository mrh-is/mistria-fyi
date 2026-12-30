import type { Locator } from "@playwright/test";

import { expect, test } from "../browser/test.js";
import { gotoApplication, initializeApplication } from "./support/application-state.js";
import { requireBox } from "./support/boxes.js";

const expectHoverOutline = async (control: Locator): Promise<void> => {
  await control.scrollIntoViewIfNeeded();
  const before = await requireBox(control);
  await expect(control).toHaveCSS("outline-style", "none");
  await control.hover();
  await expect(control).toHaveCSS("outline-style", "solid");
  await expect(control).toHaveCSS("outline-width", "2px");
  expect(await requireBox(control)).toEqual(before);
  await control.page().mouse.move(0, 0);
  await expect(control).toHaveCSS("outline-style", "none");
};

for (const theme of ["light", "dark"] as const) {
  test(`settings links and form controls respond to hover in ${theme} mode`, async ({ page }) => {
    await initializeApplication(page, theme);
    await gotoApplication(page, "/");

    const settings = page.getByRole("button", { name: "Quick settings" });
    await settings.click();
    const panel = page.getByRole("dialog", { name: "Quick settings" });

    await test.step("hover the links", async () => {
      for (const name of ["Data", "About"]) {
        const link = panel.getByRole("link", { exact: true, name });
        const restingColor = await link.evaluate((element) => getComputedStyle(element).color);
        await link.hover();
        await expect(link).not.toHaveCSS("color", restingColor);
        const hoverColor = await link.evaluate((element) => getComputedStyle(element).color);
        // oxlint-disable-next-line playwright/no-raw-locators -- decorative icons have no accessible role
        await expect(link.locator("svg").first()).toHaveCSS("color", hoverColor);
      }
    });

    await test.step("hover the controls", async () => {
      await expectHoverOutline(panel.getByRole("button", { name: "Choose language" }));
      await expectHoverOutline(panel.getByRole("switch", { name: "Show spoilers?" }));
      await panel.getByRole("button", { name: "Close Quick settings" }).click();
      await expect(panel).toBeHidden();
    });

    await test.step("hover the feedback checkboxes", async () => {
      await page.getByRole("button", { name: "Send feedback" }).click();
      const feedback = page.getByRole("dialog", { name: "Send feedback" });
      for (const name of ["Attach progress", "Attach sync log", "Email me back"]) {
        await expectHoverOutline(feedback.getByRole("checkbox", { name }));
      }
    });
  });

  test(`shelf info uses the page accent in ${theme} mode`, async ({ page }) => {
    await initializeApplication(page, theme);
    await gotoApplication(page, "/almanac");
    const info = page.getByRole("button", { name: /^About the .* shelf$/u }).first();
    await info.hover();
    const accent = await info.evaluate((element) => {
      const sample = document.createElement("span");
      sample.style.color = "var(--color-category-almanac)";
      element.append(sample);
      const { color } = getComputedStyle(sample);
      sample.remove();
      return color;
    });
    await expect(info).toHaveCSS("outline-width", "2px");
    await expect(info).toHaveCSS("outline-color", accent);
  });

  test(`Home underlines the clock on hover in ${theme} mode`, async ({ page }) => {
    await initializeApplication(page, theme);
    await gotoApplication(page, "/");
    const clock = page.getByRole("button", { name: "Spring 1, Year 1" });
    const before = await requireBox(clock);
    await expect(clock).toHaveCSS("text-decoration-line", "none");
    await clock.hover();
    await expect(clock).toHaveCSS("text-decoration-line", "underline");
    expect(await requireBox(clock)).toEqual(before);
  });
}
