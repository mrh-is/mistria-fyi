// Mocks `node:child_process`, so it runs in an isolated project (tests/vitest-isolation.test.ts).
import { ChildProcess } from "node:child_process";
import type { spawn } from "node:child_process";
import { PassThrough } from "node:stream";

import { afterEach, describe, expect, it, vi } from "vitest";

import { runWrangler } from "#scripts/lib/r2-upload/wrangler";

const spawnMock = vi.hoisted(() => vi.fn<typeof spawn>());

vi.mock(import("node:child_process"), async (importOriginal) => ({
  ...(await importOriginal()),
  spawn: spawnMock as unknown as typeof spawn,
}));

describe(runWrangler, () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    spawnMock.mockReset();
  });

  it("spawns Wrangler with the upload token as its CLOUDFLARE_API_TOKEN", async () => {
    vi.stubEnv("CLOUDFLARE_API_TOKEN", "builds-read");
    vi.stubEnv("R2_UPLOAD_TOKEN", "r2-admin");
    spawnMock.mockImplementation(() => {
      const child = Object.assign(new ChildProcess(), {
        stderr: new PassThrough(),
        stdout: new PassThrough(),
      });
      queueMicrotask(() => {
        child.emit("close", 0);
      });
      return child;
    });

    await expect(runWrangler(["r2", "bucket", "list"])).resolves.toStrictEqual({
      ok: true,
      output: "",
    });

    expect(spawnMock).toHaveBeenCalledTimes(1);
    expect(spawnMock.mock.lastCall?.[2]).toMatchObject({
      env: { CLOUDFLARE_API_TOKEN: "r2-admin" },
    });
  });
});
