import type { PreviewServer } from "vite";
import { describe, expect, it, vi } from "vitest";

import { dropValidators, uncachedPreviewPlugin } from "./vite-uncached-preview.js";

const requirePreviewHook = (env: NodeJS.ProcessEnv) => {
  const { configurePreviewServer } = uncachedPreviewPlugin(env);
  if (typeof configurePreviewServer !== "function") {
    throw new TypeError("Expected a plain hook");
  }
  return configurePreviewServer;
};

describe(dropValidators, () => {
  it("removes If-None-Match from both header forms & keeps the rest", () => {
    const request = {
      headers: { accept: "*/*", "if-none-match": '"abc"' },
      rawHeaders: ["Accept", "*/*", "If-None-Match", '"abc"', "X-Last", "If-None-Match"],
    };
    dropValidators(request);

    expect(request).toStrictEqual({
      headers: { accept: "*/*" },
      rawHeaders: ["Accept", "*/*", "X-Last", "If-None-Match"],
    });
  });
});

describe(uncachedPreviewPlugin, () => {
  it.each([
    [{}, 0],
    [{ MISTRIA_PREVIEW_PERSIST_DIR: "/state" }, 1],
  ])("adds its middleware only to Playwright previews (%j)", (env, calls) => {
    const use = vi.fn<() => void>();
    const configurePreviewServer = requirePreviewHook(env);
    void configurePreviewServer.call(
      {} as never,
      { middlewares: { use } } as unknown as PreviewServer,
    );

    expect(use).toHaveBeenCalledTimes(calls);
  });
});
