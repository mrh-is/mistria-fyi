import { render } from "@testing-library/svelte";
import { tick } from "svelte";
import { describe, expect, it } from "vitest";

import { SOURCE_FILTERS } from "#lib/data/source-filters.js";
import { toolbarState } from "#lib/stores/toolbar-state.svelte.js";
import { requireFixture } from "#lib/test-utils/require-fixture.js";
import SourceFilterRegistrationHarness from "#lib/test-utils/source-filter-registration.test-harness.svelte";

describe("registerSourceFilters", () => {
  it("does not subscribe its effect to toolbar state read during registration", async () => {
    await expect(
      (async () => {
        render(SourceFilterRegistrationHarness);
        await tick();
        const externalFilter = SOURCE_FILTERS.find(({ id }) => id !== "gathering");

        expect(externalFilter).toBeDefined();

        const registeredFilter = requireFixture(
          externalFilter,
          "Expected an external source filter",
        );
        toolbarState.registerSourceFilters("external-test", [registeredFilter]);
        await tick();
      })(),
    ).resolves.toBeUndefined();
  });
});
