import type { OnNavigate } from "$app/navigation";
import { cleanup, render } from "@testing-library/svelte";
import { createRawSnippet, tick } from "svelte";
import { afterEach, describe, expect, it, vi } from "vitest";

import { pageStub } from "#lib/test-utils/page-stub.svelte.js";

import RouteMain from "./route-main.svelte";

const navigation = vi.hoisted(() => ({
  handlers: [] as ((event: OnNavigate) => void)[],
  onNavigate(handler: (event: OnNavigate) => void) {
    navigation.handlers.push(handler);
  },
}));

vi.mock(import("$app/navigation"), () => navigation);

const children = createRawSnippet(() => ({ render: () => "<p>Page</p>" }));

const main = (): HTMLElement => {
  const element = document.querySelector("main");
  if (!element) {
    throw new Error("no <main>");
  }
  return element;
};

describe("<RouteMain>", () => {
  afterEach(() => {
    cleanup();
    pageStub.reset();
    navigation.handlers.length = 0;
  });

  it("paints a full load without the fade", () => {
    render(RouteMain, { children });

    expect(main().classList).not.toContain("motion-safe:fade-in");
  });

  it("keeps the current page at full opacity during a shallow navigation", async () => {
    pageStub.navigate("/en/sync#code");
    render(RouteMain, { children });
    for (const handler of navigation.handlers) {
      handler({ shallow: true } as OnNavigate);
    }
    pageStub.navigate("/en/sync");
    await tick();

    expect(navigation.handlers).toHaveLength(1);
    expect(main().classList).not.toContain("motion-safe:fade-in");
  });

  it("fades in the page a client-side navigation lands on", async () => {
    render(RouteMain, { children });
    for (const handler of navigation.handlers) {
      handler({} as OnNavigate);
    }
    pageStub.navigate("/en/almanac");
    await tick();

    expect(main().classList).toContain("motion-safe:fade-in");
  });
});
