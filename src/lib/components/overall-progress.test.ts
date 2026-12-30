import { page } from "$app/state";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import OverallProgress from "#lib/components/overall-progress.svelte";
import { getAllProgress } from "#lib/engine/categories.js";
import { overwriteGetLocale } from "#lib/i18n/locale-runtime.js";
import { userState } from "#lib/stores/user-state.svelte.js";
import { renderToFragment } from "#lib/test-utils/render-to-fragment.js";
import { formatNumber } from "#lib/utils/format.js";

describe("<OverallProgress>", () => {
  beforeEach(() => {
    userState.resetAll();
  });

  afterEach(() => {
    overwriteGetLocale();
    page.data.locale = "en";
  });

  it("includes every category in the overall total", () => {
    const progress = getAllProgress(userState.progressContext);
    const expectedTotal = Object.values(progress).reduce(
      (sum, category) => sum + category.total,
      0,
    );

    const total = formatNumber(expectedTotal, "en");
    const { queries } = renderToFragment(OverallProgress, { props: { progress } });

    expect(
      queries.getByRole("img", {
        name: new RegExp(`^0 of ${total} completed overall, 0%$`, "u"),
      }),
    ).not.toBeNull();
  });

  it("raises the percent sign wherever the locale puts it", () => {
    page.data.locale = "fr";
    const { container } = renderToFragment(OverallProgress, {
      props: { progress: getAllProgress(userState.progressContext) },
    });

    expect(container.querySelector(".overall-percent__sign")?.textContent).toBe("%");
    expect(container.querySelector(".overall-percent")?.textContent.trim()).toMatch(/^0\s%$/u);
  });

  it("localizes the overall progress label for Japanese", () => {
    overwriteGetLocale(() => "ja");
    page.data.locale = "ja";
    const progress = getAllProgress(userState.progressContext);
    const expectedTotal = Object.values(progress).reduce(
      (sum, category) => sum + category.total,
      0,
    );

    const total = formatNumber(expectedTotal, "ja");
    const { queries } = renderToFragment(OverallProgress, { props: { progress } });

    expect(
      queries.getByRole("img", {
        name: new RegExp(`^全体で${total}件中0件完了、0%$`, "u"),
      }),
    ).not.toBeNull();
  });

  it("localizes the overall progress label for Russian", () => {
    overwriteGetLocale(() => "ru");
    page.data.locale = "ru";
    const progress = getAllProgress(userState.progressContext);
    const expectedTotal = Object.values(progress).reduce(
      (sum, category) => sum + category.total,
      0,
    );

    const total = formatNumber(expectedTotal, "ru");
    const { queries } = renderToFragment(OverallProgress, { props: { progress } });

    expect(
      queries.getByRole("img", {
        name: new RegExp(`^Всего выполнено 0 из ${total}, 0\u00A0%$`, "u"),
      }),
    ).not.toBeNull();
  });
});
