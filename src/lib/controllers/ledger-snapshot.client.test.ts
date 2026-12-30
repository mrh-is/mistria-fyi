import { render } from "@testing-library/svelte";
import { tick } from "svelte";
import { describe, expect, it, vi } from "vitest";

import { userState } from "#lib/stores/user-state.svelte.js";

import Harness from "./ledger-snapshot.test-harness.svelte";

const renderSnapshot = () => {
  userState.resetAll();
  const build = vi.fn<(locale: string) => string[]>((locale) => [locale]);
  return { build, view: render(Harness, { build, locale: "en" }) };
};

describe("ledger snapshot", () => {
  it("captures once after mounting", async () => {
    const { build, view } = renderSnapshot();

    expect(build).not.toHaveBeenCalled();

    await tick();

    expect(build).toHaveBeenCalledExactlyOnceWith("en");
    expect(view.getByTestId("snapshot")).toHaveTextContent("en");
  });

  it("asks for a refresh when the season changes, without rebuilding", async () => {
    const { build, view } = renderSnapshot();
    await tick();
    userState.setSeason("winter");
    await tick();

    expect(view.getByTestId("needs-refresh")).toHaveTextContent("true");
    expect(build).toHaveBeenCalledTimes(1);
  });

  it("rebuilds on a locale change", async () => {
    const { build, view } = renderSnapshot();
    await tick();
    userState.setSeason("winter");
    await view.rerender({ locale: "fr" });

    expect(build).toHaveBeenLastCalledWith("fr");
    expect(view.getByTestId("snapshot")).toHaveTextContent("fr");
    expect(view.getByTestId("needs-refresh")).toHaveTextContent("false");
  });
});
