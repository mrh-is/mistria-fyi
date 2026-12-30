// Playwright `webServer` command: builds unless PLAYWRIGHT_SKIP_BUILD is `true` or `1`, stamps this
// checkout's fingerprint into the build output, then serves it with `vite preview`. The
// fingerprint lets another run's config refuse this server instead of silently testing the wrong
// checkout (see `playwright-preview-owner.ts` and #330).
import { spawn, spawnSync } from "node:child_process";
import type { ChildProcess, StdioOptions } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { hasText } from "#lib/utils/has-text.ts";
import type { Stateful } from "#lib/utils/mutable.js";
import { ASSETS_OUTPUT } from "#scripts/lib/build-output";
import { pnpmCommand } from "#scripts/lib/pnpm-command";

import { OWNER_FILE } from "./playwright-preview-owner.js";
import type { PreviewOwner } from "./playwright-preview-owner.js";
import { STALL_MARKER } from "./vite-preview-watchdog.js";

const PROBE_TIMEOUT_MS = 2000;
const DEFAULT_PROBE_INTERVAL_MS = 5000;

/**
 * Read PLAYWRIGHT_SKIP_BUILD. An unrecognized value throws: silently building would replace the
 * output that a concurrent `check:built` run is reading (#420).
 */
const parseSkipBuild = (value: string | undefined): boolean => {
  if (value === undefined || value === "" || value === "false" || value === "0") {
    return false;
  }
  if (value === "true" || value === "1") {
    return true;
  }
  throw new Error(`PLAYWRIGHT_SKIP_BUILD must be "true", "1", "false", or "0", not "${value}".`);
};

interface PreviewOptions {
  readonly args?: readonly string[];
  readonly checkout: string;
  readonly command?: string;
  /** Add to the log instead of clearing it. */
  readonly keepLog?: boolean;
  readonly port: string;
  readonly probeIntervalMs?: number;
  readonly skipBuild: boolean;
  /** Stop the preview if it isn't listening after this long; see `vite-preview-watchdog.ts`. */
  readonly stallMs?: number;
}

const logPath = (checkout: string, port: string): string =>
  path.join(checkout, ".playwright-artifacts", `preview-${port}.log`);

type PreviewLog = (event: string, details?: object) => void;

/** Logs JSON lines to the port's file & to standard error, with the time since the start. */
const openLog = (logFile: string, keepLog: boolean): PreviewLog => {
  const started = Date.now();
  mkdirSync(path.dirname(logFile), { recursive: true });
  if (!keepLog) {
    writeFileSync(logFile, "");
  }
  return (event, details = {}) => {
    const line = `${JSON.stringify({ elapsedMs: Date.now() - started, event, ...details })}\n`;
    appendFileSync(logFile, line);
    process.stderr.write(`[preview] ${line}`);
  };
};

/** Builds the app. Returns the exit status to use when it failed, or 0. */
const buildApp = (checkout: string, log: PreviewLog): number => {
  log("build-start");
  const pnpm = pnpmCommand(["run", "build"]);
  const build = spawnSync(pnpm.command, pnpm.args, {
    cwd: checkout,
    shell: pnpm.shell,
    stdio: "inherit",
  });
  log("build-exit", { code: build.status, error: build.error?.message, signal: build.signal });
  return build.status ?? 1;
};

const stampOwner = (checkout: string): void => {
  // `vite preview` serves the built Worker, whose static files are in the Build Output.
  const assetsDir = path.join(checkout, ASSETS_OUTPUT);
  mkdirSync(assetsDir, { recursive: true });
  const owner: PreviewOwner = { checkout, startedAt: new Date().toISOString() };
  writeFileSync(path.join(assetsDir, OWNER_FILE), JSON.stringify(owner));
};

/**
 * An empty folder for this port's KV & cache state. Miniflare keeps them in SQLite files under
 * `.cloudflare/state` by default. Two previews in one checkout (accessibility & PWA, on different
 * ports) then race to create the same `metadata.sqlite` files and one dies with SQLITE_BUSY (#19).
 * `.wrangler` is gitignored and outside the build output.
 */
const resetPersistDir = (checkout: string, port: string): string => {
  const persistDir = path.join(checkout, ".wrangler", "preview-state", port);
  rmSync(persistDir, { force: true, recursive: true });
  mkdirSync(persistDir, { recursive: true });
  return persistDir;
};

const spawnPreview = (options: PreviewOptions, log: PreviewLog): ChildProcess => {
  const { checkout, port } = options;
  const { args, command, shell } = hasText(options.command)
    ? { args: options.args ?? [], command: options.command, shell: false }
    : pnpmCommand(["run", "preview", "--host", "127.0.0.1", "--port", port]);
  stampOwner(checkout);
  const persistDir = resetPersistDir(checkout, port);
  log("spawn", { args, command, persistDir });
  const env = {
    ...process.env,
    MISTRIA_PREVIEW_PERSIST_DIR: persistDir,
    MISTRIA_PREVIEW_STALL_MS: String(options.stallMs ?? 0),
  };
  // Standard output & standard error are piped, so that the log keeps them too.
  const stdio: StdioOptions = ["ignore", "pipe", "pipe"];
  const preview = spawn(command, args, { cwd: checkout, env, shell, stdio });
  copyOutput(preview, logPath(checkout, port));
  return preview;
};

const copyOutput = (preview: Stateful<ChildProcess>, logFile: string): void => {
  for (const [stream, output] of [
    [preview.stdout, process.stdout],
    [preview.stderr, process.stderr],
  ] as const) {
    stream?.on("data", (chunk: Buffer) => {
      appendFileSync(logFile, chunk);
      output.write(chunk);
    });
  }
};

const describeError = (error: unknown): string => {
  if (!(error instanceof Error)) {
    return String(error);
  }
  return `${error.message}${error.cause instanceof Error ? `: ${error.cause.message}` : ""}`;
};

const probeUrl = async (url: string): Promise<string> => {
  try {
    const response = await fetch(url, {
      redirect: "manual",
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    await response.body?.cancel();
    return `HTTP ${String(response.status)}`;
  } catch (error) {
    return describeError(error);
  }
};

interface ReadinessProbe {
  /** The last probe's result. */
  readonly last: () => string;
  readonly stop: () => void;
}

/** Requests a page now & at each interval, one at a time, and logs each result until stopped. */
const startProbing = (
  { port, probeIntervalMs = DEFAULT_PROBE_INTERVAL_MS }: PreviewOptions,
  pid: number | undefined,
  log: PreviewLog,
): ReadinessProbe => {
  const url = `http://127.0.0.1:${port}/en`;
  const state = { last: "not probed", probing: false, stopped: false };
  const probe = async (): Promise<void> => {
    if (state.probing) {
      return;
    }
    state.probing = true;
    const result = await probeUrl(url);
    state.probing = false;
    if (!state.stopped) {
      state.last = result;
      log("readiness-probe", { pid, result, url });
    }
  };
  const timer = setInterval(() => {
    void probe();
  }, probeIntervalMs);
  void probe();
  return {
    last: () => state.last,
    stop: () => {
      state.stopped = true;
      clearInterval(timer);
    },
  };
};

/** Calls `stop` when this process is interrupted. Returns a function that stops listening. */
const onShutdown = (stop: (signal: NodeJS.Signals) => void): (() => void) => {
  const interrupt = () => {
    stop("SIGINT");
  };
  const terminate = () => {
    stop("SIGTERM");
  };
  process.on("SIGINT", interrupt);
  process.on("SIGTERM", terminate);
  return () => {
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", terminate);
  };
};

/** Probes the preview until it exits, passes interrupts on to it, & logs how it ended. */
const supervise = (
  preview: Stateful<ChildProcess>,
  options: PreviewOptions,
  log: PreviewLog,
): void => {
  const probe = startProbing(options, preview.pid, log);
  const stopListening = onShutdown((signal) => {
    log("shutdown", { lastProbe: probe.last(), pid: preview.pid, signal });
    preview.kill(signal);
  });
  const cleanup = (): void => {
    probe.stop();
    stopListening();
  };
  preview.on("spawn", () => {
    log("spawned", { pid: preview.pid });
  });
  preview.on("error", (error) => {
    cleanup();
    log("spawn-error", { error: error.message });
    process.exitCode = 1;
  });
  preview.on("exit", (code, signal) => {
    cleanup();
    log("exit", { code, lastProbe: probe.last(), signal });
  });
};

const runPreview = (options: PreviewOptions): ChildProcess | undefined => {
  const { checkout, port, skipBuild } = options;
  const log = openLog(logPath(checkout, port), options.keepLog === true);
  log("start", { checkout, node: process.version, port, skipBuild });
  const buildStatus = skipBuild ? 0 : buildApp(checkout, log);
  if (buildStatus !== 0) {
    process.exitCode = buildStatus;
    return undefined;
  }
  const preview = spawnPreview(options, log);
  supervise(preview, options, log);
  return preview;
};

/** Well above a normal start (about four seconds on CI), & leaves time for a second one. */
const STALL_MS = 40_000;

/**
 * Run the preview, and start it once more if it hangs before listening. The hang is rare & not yet
 * explained (#630); the watchdog's log line records what the first one was waiting on.
 */
const main = (options: PreviewOptions, restarted = false): void => {
  const { checkout, port } = options;
  const preview = runPreview(options);
  // `exit` can precede pipe draining. Preserve the complete crash tail before relaying a signal.
  preview?.on("close", (code, signal) => {
    if (!restarted && readFileSync(logPath(checkout, port), "utf8").includes(STALL_MARKER)) {
      main({ checkout, keepLog: true, port, skipBuild: true }, true);
      return;
    }
    if (signal !== null) {
      process.kill(process.pid, signal);
    }
    process.exitCode = code ?? 1;
  });
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = process.env.PLAYWRIGHT_PREVIEW_PORT;
  if (port === undefined) {
    throw new Error("PLAYWRIGHT_PREVIEW_PORT is required.");
  }
  main({
    checkout: process.cwd(),
    port,
    skipBuild: parseSkipBuild(process.env.PLAYWRIGHT_SKIP_BUILD),
    stallMs: STALL_MS,
  });
}

export { parseSkipBuild, runPreview };
export type { PreviewOptions };
