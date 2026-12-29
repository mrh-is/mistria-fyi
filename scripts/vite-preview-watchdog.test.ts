import { createServer } from "node:http";

import type { PreviewServer } from "vite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { STALL_MARKER, previewWatchdogPlugin } from "./vite-preview-watchdog.js";

const start = (env: NodeJS.ProcessEnv, isPreview = true) => {
  const exit = vi.spyOn(process, "exit").mockReturnValue(undefined as never);
  const write = vi.spyOn(process.stderr, "write").mockReturnValue(true);
  const { config, configurePreviewServer } = previewWatchdogPlugin(env);
  if (typeof config !== "function" || typeof configurePreviewServer !== "function") {
    throw new TypeError("Expected plain hooks");
  }
  void config.call({} as never, {}, { command: "serve", isPreview, mode: "production" });
  const httpServer = createServer();
  void configurePreviewServer.call({} as never, { httpServer } as unknown as PreviewServer);
  return { exit, httpServer, write };
};

describe("the preview watchdog", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("logs the active handles & exits when the preview never listens", () => {
    const { exit, write } = start({ MISTRIA_PREVIEW_STALL_MS: "1000" });
    vi.advanceTimersByTime(1000);

    expect(write).toHaveBeenCalledWith(expect.stringContaining(`${STALL_MARKER} after 1000 ms: [`));
    expect(exit).toHaveBeenCalledWith(1);
  });

  it("does nothing once the preview is listening", () => {
    const { exit, httpServer } = start({ MISTRIA_PREVIEW_STALL_MS: "1000" });
    httpServer.emit("listening");
    vi.advanceTimersByTime(5000);

    expect(exit).not.toHaveBeenCalled();
  });

  it.each([
    ["without a time limit", {}, true],
    ["outside a preview", { MISTRIA_PREVIEW_STALL_MS: "1000" }, false],
  ])("stays off %s", (_label, env, isPreview) => {
    const { exit } = start(env, isPreview);
    vi.advanceTimersByTime(5000);

    expect(exit).not.toHaveBeenCalled();
  });
});
