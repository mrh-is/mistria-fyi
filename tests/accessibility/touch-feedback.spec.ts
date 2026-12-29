import type { CDPSession, ElementHandle, Locator, Page } from "@playwright/test";

import { PROGRESS_STORAGE_KEY } from "../../src/lib/stores/storage-keys.js";
import { expect, test } from "../browser/test.js";
import {
  gotoRenderedApplication,
  initializeApplication,
  waitForRendering,
} from "./support/application-state.js";
import { requireBox } from "./support/boxes.js";

const readFeedback = (element: Element): string => {
  const style = getComputedStyle(element);
  return [style.backgroundColor, style.outlineColor, style.outlineWidth, style.transform].join(";");
};

const feedback = (target: Locator): Promise<string> => target.evaluate(readFeedback);
const readRestingProgressAndScroll = async (page: Page) => {
  await expect
    .poll(() => page.evaluate((key) => localStorage.getItem(key), PROGRESS_STORAGE_KEY))
    .not.toBeNull();
  const originalProgress = await page.evaluate(
    (key) => localStorage.getItem(key),
    PROGRESS_STORAGE_KEY,
  );
  const originalScroll = await page.evaluate(() => scrollY);
  return { originalProgress, originalScroll };
};

const captureControlBeforeScroll = async (target: Locator, page: Page, paint: Locator) => {
  await target.scrollIntoViewIfNeeded();
  await waitForRendering(page);
  const stableTarget = await target.elementHandle();
  const stablePaint = await paint.elementHandle();
  const original = await stablePaint.evaluate(readFeedback);
  const originalState = await stableTarget.evaluate((element) => ({
    checked: element.getAttribute("aria-checked"),
    className: element.getAttribute("class"),
    expanded: element.getAttribute("aria-expanded"),
    label: element.getAttribute("aria-label"),
    text: element.textContent,
  }));
  const originalUrl = page.url();
  const { originalProgress, originalScroll } = await readRestingProgressAndScroll(page);
  return {
    original,
    originalProgress,
    originalScroll,
    originalState,
    originalUrl,
    stablePaint,
    stableTarget,
  };
};

const scrollControlWithTouch = async ({
  target,
  page,
  originalScroll,
  stablePaint,
  original,
}: {
  original: string;
  originalScroll: number;
  page: Page;
  stablePaint: ElementHandle<HTMLElement | SVGElement>;
  target: Locator;
}) => {
  const box = await requireBox(target);
  const client = await page.context().newCDPSession(page);
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await client.send("Input.dispatchTouchEvent", {
    touchPoints: [{ x, y }],
    type: "touchStart",
  });
  await client.send("Input.dispatchTouchEvent", {
    touchPoints: [{ x, y: Math.max(1, y - 120) }],
    type: "touchMove",
  });
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(originalScroll);
  await expect.poll(() => stablePaint.evaluate(readFeedback)).toBe(original);
  await client.send("Input.dispatchTouchEvent", { touchPoints: [], type: "touchEnd" });
  return client;
};

const verifyTouchScrollPreservedControl = async ({
  stablePaint,
  original,
  stableTarget,
  originalState,
  page,
  originalUrl,
  originalProgress,
  client,
}: {
  client: CDPSession;
  original: string;
  originalProgress: null | string;
  originalState: {
    checked: null | string;
    className: null | string;
    expanded: null | string;
    label: null | string;
    text: string;
  };
  originalUrl: string;
  page: Page;
  stablePaint: ElementHandle<HTMLElement | SVGElement>;
  stableTarget: ElementHandle<HTMLElement | SVGElement>;
}) => {
  await expect.poll(() => stablePaint.evaluate(readFeedback)).toBe(original);
  expect(await stableTarget.evaluate((element) => element.isConnected)).toBe(true);
  expect(
    await stableTarget.evaluate((element) => ({
      checked: element.getAttribute("aria-checked"),
      className: element.getAttribute("class"),
      expanded: element.getAttribute("aria-expanded"),
      label: element.getAttribute("aria-label"),
      text: element.textContent,
    })),
  ).toEqual(originalState);
  await expect(page).toHaveURL(originalUrl);
  expect(await page.evaluate((key) => localStorage.getItem(key), PROGRESS_STORAGE_KEY)).toBe(
    originalProgress,
  );
  await client.detach();
};

const scrollFromControl = async (page: Page, target: Locator, paint = target): Promise<void> => {
  const {
    stableTarget,
    stablePaint,
    original,
    originalState,
    originalUrl,
    originalProgress,
    originalScroll,
  } = await captureControlBeforeScroll(target, page, paint);
  const client = await scrollControlWithTouch({
    original,
    originalScroll,
    page,
    stablePaint,
    target,
  });
  await verifyTouchScrollPreservedControl({
    client,
    original,
    originalProgress,
    originalState,
    originalUrl,
    page,
    stablePaint,
    stableTarget,
  });
};
const tapAndScrollArtifactSection = async (page: Page) => {
  await gotoRenderedApplication(page, "/almanac");
  const section = page.getByRole("button", { name: /^Artifacts,/u });
  await section.tap();
  await waitForRendering(page);
  await scrollFromControl(page, section);
  const original = await feedback(section);
  await section.tap();
  await expect(section).toHaveAttribute("aria-expanded", "false");
  await expect.poll(() => feedback(section)).toBe(original);
  return { original, section };
};

const verifyPressedArtifactFeedback = async (section: Locator, page: Page, original: string) => {
  const box = await requireBox(section);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect.poll(() => feedback(section)).not.toBe(original);
  await page.mouse.up();
  await expect(section).toHaveAttribute("aria-expanded", "true");
  await expect.poll(() => feedback(section)).toBe(original);
  await waitForRendering(page);
  await scrollFromControl(page, page.getByRole("button", { name: /^Check /u }).first());
};

const openMineSpoilerForTouch = async (page: Page) => {
  await page.setViewportSize({ height: 500, width: 390 });
  await gotoRenderedApplication(page, "/mines");
  await page.getByRole("button", { expanded: false, name: "Not now" }).first().tap();
  const spoiler = page.getByRole("button", { name: "Reveal spoiler" }).first();
  const mask = spoiler.getByTestId("spoiler-cover-mask");
  await scrollFromControl(page, spoiler, mask);
  return { mask, spoiler };
};

const verifyPressedSpoilerFeedback = async (spoiler: Locator, page: Page, mask: Locator) => {
  await spoiler.scrollIntoViewIfNeeded();
  await page.mouse.move(0, 0);
  const originalMask = await feedback(mask);
  await spoiler.hover();
  await expect.poll(() => feedback(mask)).toBe(originalMask);
  await page.mouse.down();
  await expect.poll(() => feedback(mask)).not.toBe(originalMask);
  await page.mouse.move(0, 0);
  await page.mouse.up();
  await expect.poll(() => feedback(mask)).toBe(originalMask);
};

test.describe("touch feedback", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { height: 800, width: 390 } });

  for (const theme of ["light", "dark"] as const) {
    test(`${theme} scroll gestures clear row, section, & stripe feedback`, async ({ page }) => {
      await initializeApplication(page, theme);
      await gotoRenderedApplication(page, "/");
      await scrollFromControl(page, page.getByRole("link", { name: /^Almanac,/u }));
      const { section, original } = await tapAndScrollArtifactSection(page);
      await verifyPressedArtifactFeedback(section, page, original);
      const { spoiler, mask } = await openMineSpoilerForTouch(page);
      await verifyPressedSpoilerFeedback(spoiler, page, mask);
    });
  }
});
const verifyHoverClearsWhenPointerLeaves = async (
  section: Locator,
  original: string,
  page: Page,
) => {
  await section.hover();
  await expect.poll(() => feedback(section)).not.toBe(original);
  await page.mouse.move(0, 0);
  await expect.poll(() => feedback(section)).toBe(original);
};

test("mouse hover & keyboard focus retain row feedback", async ({ page }) => {
  await initializeApplication(page, "light");
  await gotoRenderedApplication(page, "/almanac");
  const section = page.getByRole("button", { name: /^Artifacts,/u });
  const original = await feedback(section);
  await verifyHoverClearsWhenPointerLeaves(section, original, page);
  await page.keyboard.press("Tab");
  await section.focus();
  await expect(section).toBeFocused();
  await expect(section).toHaveCSS("outline-style", "solid");
  await expect(section).toHaveCSS("outline-width", "2px");
});
