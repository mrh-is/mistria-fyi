import { afterEach, describe, expect, it } from "vitest";

import CosmeticsContent from "#lib/components/cosmetics-content.svelte";
import { trackerData } from "#lib/data/index.js";
import { SOURCE_FILTERS } from "#lib/data/source-filters.js";
import { toolbarState } from "#lib/stores/toolbar-state.svelte.js";
import { userState } from "#lib/stores/user-state.svelte.js";
import { renderToFragmentWithFeedback } from "#lib/test-utils/render-to-fragment-with-feedback.js";
import { requireFixture } from "#lib/test-utils/require-fixture.js";
import { hasText } from "#lib/utils/has-text.js";

const requireText = (value: null | string | undefined, message: string): string => {
  if (!hasText(value)) {
    throw new Error(message);
  }
  return value;
};

describe("source-filtered content", () => {
  afterEach(() => {
    toolbarState.unregisterSourceFilters("test");
    userState.resetAll();
  });

  it("takes a cosmetic slot off the page when every row is excluded by source groups", () => {
    const coveredTypes = new Set(SOURCE_FILTERS.flatMap(({ types }) => types));
    const cosmeticsBySlot = Object.groupBy(
      Object.values(trackerData.cosmetics),
      ({ slot }) => slot,
    );
    const coveredSlot = requireFixture(
      Object.entries(cosmeticsBySlot).find(([, cosmetics]) =>
        cosmetics.every(({ sources }) => sources.every(({ type }) => coveredTypes.has(type))),
      ),
      "Expected a cosmetic slot with covered source types",
    );
    const slotLabel = requireText(
      { back: "Back", eyes: "Eyes", facial_hair: "Facial Hair" }[coveredSlot[0]],
      `Add a heading for slot "${coveredSlot[0]}" to this test`,
    );

    expect(
      renderToFragmentWithFeedback(CosmeticsContent, { props: { locale: "en" } }).text,
    ).toContain(slotLabel);

    toolbarState.registerSourceFilters("test", SOURCE_FILTERS);
    toolbarState.hideAllSourceFilters();

    const { container } = renderToFragmentWithFeedback(CosmeticsContent, {
      props: { locale: "en" },
    });
    const shown = [...container.querySelectorAll("[data-tracker-section]:not([hidden])")];

    expect(shown.map((section) => section.textContent).join(" ")).not.toContain(slotLabel);
  });
});
