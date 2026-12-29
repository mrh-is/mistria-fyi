import type { Plugin } from "vite";

/** `playwright-preview.ts` looks for this in the preview's output before it starts another one. */
const STALL_MARKER = "[preview-watchdog] stalled";

/** What the event loop is waiting on: sockets, pipes, child processes, & timers. */
const activeHandles = (): string => {
  // The CI log is public, so read only the handles and leave out the environment variables.
  process.report.excludeEnv = true;
  const { libuv } = process.report.getReport() as { libuv?: { is_active?: boolean }[] };
  return JSON.stringify((libuv ?? []).filter((handle) => handle.is_active === true));
};

/**
 * Stops a Playwright preview that never starts listening, and logs what it was waiting on. On CI,
 * the preview occasionally hangs before it opens its port (#630).
 */
const previewWatchdogPlugin = (env: Readonly<NodeJS.ProcessEnv> = process.env): Plugin => {
  const stallMs = Number(env.MISTRIA_PREVIEW_STALL_MS ?? 0);
  let timer: NodeJS.Timeout | undefined;
  return {
    config(_config, { isPreview }) {
      if (isPreview !== true || !(stallMs > 0) || timer) {
        return;
      }
      timer = setTimeout(() => {
        process.stderr.write(`${STALL_MARKER} after ${String(stallMs)} ms: ${activeHandles()}\n`);
        // The hung startup never returns control, so setting `process.exitCode` would not end it.
        process.exit(1);
      }, stallMs);
    },
    configurePreviewServer(server) {
      server.httpServer.once("listening", () => {
        clearTimeout(timer);
      });
    },
    enforce: "pre",
    name: "mistria:preview-watchdog",
  };
};

export { previewWatchdogPlugin, STALL_MARKER };
