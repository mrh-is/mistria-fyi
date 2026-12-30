import type { ChildProcess } from "node:child_process";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it, vi } from "vitest";

import { requireFixture } from "#lib/test-utils/require-fixture.js";

import { parseSkipBuild, runPreview } from "./playwright-preview.js";

const directories: string[] = [];

const tearDown = () => {
  process.exitCode = 0;
  for (const directory of directories.splice(0)) {
    rmSync(directory, { force: true, recursive: true });
  }
};

const launch = (source: string) => {
  const checkout = mkdtempSync(join(tmpdir(), "mistria-preview-"));
  directories.push(checkout);
  const child = runPreview({
    args: ["-e", source],
    checkout,
    command: process.execPath,
    port: "4188",
    probeIntervalMs: 10,
    skipBuild: true,
  });
  if (!child) {
    throw new Error("Preview did not spawn");
  }
  return {
    child,
    read: () => readFileSync(join(checkout, ".playwright-artifacts/preview-4188.log"), "utf8"),
  };
};
const mockPreviewReadinessTransitions = () => {
  const fetch = vi
    .fn<() => Promise<Response>>()
    .mockRejectedValueOnce(new Error("connection refused"))
    .mockResolvedValue(new Response("ready", { status: 200 }));
  vi.stubGlobal("fetch", fetch);
  return fetch;
};

const launchMissingPreviewCommand = () => {
  const checkout = mkdtempSync(join(tmpdir(), "mistria-preview-"));
  directories.push(checkout);
  const child = runPreview({
    checkout,
    command: join(checkout, "missing-command"),
    port: "4188",
    skipBuild: true,
  });
  if (!child) {
    throw new Error("Expected a child handle");
  }
  const closed = Promise.withResolvers<void>();
  return { checkout, child, closed };
};

const stopPreviewProcess = async (child: ChildProcess): Promise<void> => {
  if (child.pid !== undefined) {
    process.kill(-child.pid, "SIGKILL");
  }
  await once(child, "close");
};

describe("the Playwright preview server", () => {
  afterEach(tearDown);

  it("captures subprocess output, readiness transitions, & exit status", async () => {
    const fetch = mockPreviewReadinessTransitions();
    const preview = launch(
      "console.log('preview output'); console.error('preview error'); setTimeout(() => process.exit(7), 100)",
    );
    await once(preview.child, "close");

    for (const message of [
      "preview output",
      "preview error",
      "connection refused",
      "HTTP 200",
      '"code":7',
    ]) {
      expect(preview.read()).toContain(message);
    }

    expect(preview.read()).not.toContain("build-start");

    const probes = fetch.mock.calls.length;
    await delay(30);

    expect(fetch).toHaveBeenCalledTimes(probes);
  });

  it("records the last failed probe on graceful termination of a stalled preview", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<() => Promise<never>>().mockRejectedValue(new Error("connection refused")),
    );
    const preview = launch("setInterval(() => {}, 1000)");
    await once(preview.child, "spawn");
    await delay(30);
    process.emit("SIGTERM");
    await once(preview.child, "close");

    expect(preview.read()).toContain('"event":"shutdown"');
    expect(preview.read()).toContain('"lastProbe":"connection refused"');
    expect(preview.read()).toContain('"signal":"SIGTERM"');
  });

  it("records spawn failures and clears the probe timer", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<() => Promise<never>>().mockRejectedValue(new Error("connection refused")),
    );
    const { checkout, child, closed } = launchMissingPreviewCommand();
    child.on("close", () => {
      closed.resolve();
    });
    await closed.promise;

    expect(
      readFileSync(join(checkout, ".playwright-artifacts/preview-4188.log"), "utf8"),
    ).toContain('"event":"spawn-error"');
    expect(process.exitCode).toBe(1);
  });

  it("records a failed build & does not start preview", () => {
    const checkout = mkdtempSync(join(tmpdir(), "mistria-preview-"));
    directories.push(checkout);
    // A Node fake runs on every platform; the script launches pnpm through `npm_execpath`.
    writeFileSync(join(checkout, "pnpm.cjs"), "process.exitCode = 9;\n");
    vi.stubEnv("npm_execpath", join(checkout, "pnpm.cjs"));

    expect(runPreview({ checkout, port: "4188", skipBuild: false })).toBeUndefined();

    const log = readFileSync(join(checkout, ".playwright-artifacts/preview-4188.log"), "utf8");

    expect(log).toContain('"event":"build-exit","code":9');
    expect(log).not.toContain('"event":"spawn"');
    expect(process.exitCode).toBe(9);
  });
});

const cliFixture = (source: string) => {
  const checkout = mkdtempSync(join(tmpdir(), "mistria-preview-"));
  directories.push(checkout);
  writeFileSync(join(checkout, "child.cjs"), source);
  // Windows environment keys are case-insensitive & pnpm may export `NPM_EXECPATH`, so drop every
  // spelling before pointing the launcher at the fake.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => key.toLowerCase() !== "npm_execpath"),
  );
  return {
    args: [
      "--import",
      import.meta.resolve("tsx"),
      fileURLToPath(new URL("playwright-preview.ts", import.meta.url)),
    ],
    options: {
      cwd: checkout,
      env: {
        ...env,
        PLAYWRIGHT_PREVIEW_PORT: "4188",
        PLAYWRIGHT_SKIP_BUILD: "true",
        npm_execpath: join(checkout, "child.cjs"),
      },
    },
    read: () => readFileSync(join(checkout, ".playwright-artifacts/preview-4188.log"), "utf8"),
  };
};

// Windows has no POSIX signals or process groups: `process.kill` there terminates without a
// signal to relay, and a negative PID names no group.
const onWindows = process.platform === "win32";

describe("the Playwright preview server's restarts, shutdown, & settings", () => {
  afterEach(tearDown);

  it.skipIf(onWindows)(
    "drains the complete subprocess crash tail before relaying its signal",
    () => {
      const fixture = cliFixture(
        'const fs = require("node:fs"); const tail = Buffer.alloc(262144, 120); let offset = 0; while (offset < tail.length) offset += fs.writeSync(2, tail, offset, tail.length - offset); process.kill(process.pid, "SIGTERM")',
      );
      const result = spawnSync(process.execPath, fixture.args, {
        ...fixture.options,
        encoding: "utf8",
        timeout: 10_000,
      });

      expect([result.signal, result.stderr]).toStrictEqual(["SIGTERM", expect.any(String)]);

      // Probe/exit records can interleave between pipe chunks; compare only the emitted payload.
      const payload = fixture.read().replaceAll(/\{"elapsedMs":[^\n]*\}\n/gu, "");

      expect(payload).toBe("x".repeat(262_144));
    },
  );

  it.skipIf(onWindows)(
    "leaves diagnostics on disk after Playwright-style process-group force-kill",
    async () => {
      const fixture = cliFixture('console.error("stalled preview"); setInterval(() => {}, 1000)');
      const child = spawn(process.execPath, fixture.args, {
        ...fixture.options,
        detached: true,
        stdio: "ignore",
      });
      try {
        await vi.waitFor(
          () => {
            const diagnostics = fixture.read();

            expect(diagnostics).toContain("stalled preview");
            expect(diagnostics).toContain('"event":"readiness-probe"');
          },
          { timeout: 10_000 },
        );
      } finally {
        await stopPreviewProcess(child);
      }

      expect(fixture.read()).toContain('"event":"readiness-probe"');
      expect(fixture.read()).not.toContain('"event":"shutdown"');
    },
  );

  it.each([
    ["restarts a preview that stalled", "[preview-watchdog] stalled after 1 ms: []", 2],
    ["doesn't restart one that crashed", "some other error", 1],
  ])("%s", (_label, message, starts) => {
    const fixture = cliFixture(
      `console.error(${JSON.stringify(message)}); console.error("limit=" + process.env.MISTRIA_PREVIEW_STALL_MS); process.exitCode = 3;`,
    );
    const result = spawnSync(process.execPath, fixture.args, {
      ...fixture.options,
      timeout: 10_000,
    });
    const log = fixture.read();

    expect(result.status).toBe(3);
    expect(log.match(/"event":"start"/gu)).toHaveLength(starts);
    expect(log.match(/limit=\d+/gu)).toStrictEqual(["limit=40000", "limit=0"].slice(0, starts));
  });

  it("gives each port its own Miniflare persistence directory (#19)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<() => Promise<Response>>().mockResolvedValue(new Response("ready", { status: 200 })),
    );
    const preview = launch("console.log('persist=' + process.env.MISTRIA_PREVIEW_PERSIST_DIR)");
    await once(preview.child, "close");
    const checkout = /"checkout":"(?<path>[^"]+)"/u.exec(preview.read())?.[1];

    expect(checkout).toBeDefined();
    expect(preview.read()).toContain(
      `persist=${join(requireFixture(checkout, "Missing preview checkout path"), ".wrangler", "preview-state", "4188")}`,
    );
  });

  it.each([
    [undefined, false],
    ["", false],
    ["false", false],
    ["0", false],
    ["true", true],
    ["1", true],
  ])("reads PLAYWRIGHT_SKIP_BUILD=%j as %s", (value, expected) => {
    expect(parseSkipBuild(value)).toBe(expected);
  });

  it.each(["yes", "TRUE", " true"])("refuses PLAYWRIGHT_SKIP_BUILD=%j", (value) => {
    expect(() => parseSkipBuild(value)).toThrow(/PLAYWRIGHT_SKIP_BUILD must be/u);
  });
});
