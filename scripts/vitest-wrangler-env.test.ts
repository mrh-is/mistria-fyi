import { existsSync, rmSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  configureLocalWranglerEnv,
  configureVitestWranglerEnv,
  resolvePlatformProxyPersistence,
} from "./vitest-wrangler-env.js";

const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { force: true, recursive: true });
  }
});

function configure(env: NodeJS.ProcessEnv): string | undefined {
  const directory = configureVitestWranglerEnv(env);
  if (directory) directories.push(directory);
  return directory;
}

describe("Vitest Wrangler environment", () => {
  it.each([undefined, "false"])("leaves non-test environments unchanged (%s)", (vitest) => {
    const env = { VITEST: vitest };

    expect(configure(env)).toBeUndefined();
    expect(env).toEqual({ VITEST: vitest });
  });

  it("creates writable, isolated defaults for logs & the worker registry", () => {
    const env: NodeJS.ProcessEnv = { VITEST: "true" };
    const directory = configure(env);

    expect(directory).toBeDefined();

    if (directory === undefined) throw new Error("Expected a temporary Wrangler directory");

    expect(isAbsolute(directory)).toBe(true);
    expect(existsSync(directory)).toBe(true);
    expect(env.XDG_CONFIG_HOME).toBe(join(directory, "config"));
    expect(env.WRANGLER_LOG_PATH).toBe(join(directory, "logs"));
    expect(configure({ VITEST: "true" })).not.toBe(directory);
  });

  it.each(["XDG_CONFIG_HOME", "WRANGLER_LOG_PATH"])("preserves an explicit %s", (key) => {
    const env: NodeJS.ProcessEnv = { [key]: "/custom/path", VITEST: "true" };

    expect(configure(env)).toBeDefined();
    expect(env[key]).toBe("/custom/path");
  });

  it("inherits configured paths without allocating another directory", () => {
    const env: NodeJS.ProcessEnv = { VITEST: "true" };
    configure(env);
    const inherited = { ...env };

    expect(configure(inherited)).toBeUndefined();
    expect(inherited).toEqual(env);
  });
});

describe("Local Wrangler environment", () => {
  const checkout = "/repo/worktree";

  it("keeps dev & preview registry and log writes inside the checkout", () => {
    const env: NodeJS.ProcessEnv = {};
    configureLocalWranglerEnv(checkout, env);

    expect(env).toEqual({
      WRANGLER_LOG_PATH: join(checkout, ".wrangler", "logs"),
      WRANGLER_REGISTRY_PATH: join(checkout, ".wrangler", "registry"),
    });
  });

  it.each(["WRANGLER_REGISTRY_PATH", "WRANGLER_LOG_PATH"])("preserves an explicit %s", (key) => {
    const env: NodeJS.ProcessEnv = { [key]: "/custom/path" };
    configureLocalWranglerEnv(checkout, env);

    expect(env[key]).toBe("/custom/path");
  });

  it("leaves Vitest to its temporary directory", () => {
    const env: NodeJS.ProcessEnv = { VITEST: "true" };
    configureLocalWranglerEnv(checkout, env);

    expect(env).toEqual({ VITEST: "true" });
  });
});

describe("Cloudflare platform proxy persistence", () => {
  it.each([undefined, "/preview/state"])(
    "gives Vitest temporary state (preview path %s)",
    (path) => {
      expect(
        resolvePlatformProxyPersistence({ MISTRIA_PREVIEW_PERSIST_DIR: path, VITEST: "true" }),
      ).toBe(false);
    },
  );

  it("keeps the preview directory when running outside Vitest", () => {
    expect(
      resolvePlatformProxyPersistence({ MISTRIA_PREVIEW_PERSIST_DIR: "/preview/state" }),
    ).toEqual({
      path: "/preview/state",
    });
  });

  it("uses Wrangler's default state directory for ordinary dev servers", () => {
    expect(resolvePlatformProxyPersistence({})).toBeUndefined();
  });
});
