import { existsSync, rmSync } from "node:fs";
import { isAbsolute, join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { requireFixture } from "#lib/test-utils/require-fixture.js";
import { hasText } from "#lib/utils/has-text.ts";

import {
  configureLocalWranglerEnv,
  configureVitestWranglerEnv,
  resolvePlatformProxyPersistence,
} from "./vitest-wrangler-env.js";

const directories: string[] = [];

const tearDown = () => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { force: true, recursive: true });
  }
};

const configure = (env: NodeJS.ProcessEnv): string | undefined => {
  const directory = configureVitestWranglerEnv(env);
  if (hasText(directory)) {
    directories.push(directory);
  }
  return directory;
};

describe("the Vitest Wrangler environment", () => {
  afterEach(tearDown);

  it.each([undefined, "false"])("leaves non-test environments unchanged (%s)", (vitest) => {
    const env = { VITEST: vitest };

    expect(configure(env)).toBeUndefined();
    expect(env).toStrictEqual({ VITEST: vitest });
  });

  it("creates writable, isolated defaults for logs & the worker registry", () => {
    const env: NodeJS.ProcessEnv = { VITEST: "true" };
    const directory = configure(env);

    expect(directory).toBeDefined();

    const sandbox = requireFixture(directory, "Expected isolated Wrangler directory");

    expect({ absolute: isAbsolute(sandbox), exists: existsSync(sandbox) }).toStrictEqual({
      absolute: true,
      exists: true,
    });
    expect(env.XDG_CONFIG_HOME).toBe(join(sandbox, "config"));
    expect(env.WRANGLER_LOG_PATH).toBe(join(sandbox, "logs"));
    expect(configure({ VITEST: "true" })).not.toBe(directory);
  });

  it.each(["XDG_CONFIG_HOME", "WRANGLER_LOG_PATH"])("preserves an explicit %s", (key) => {
    const env: NodeJS.ProcessEnv = { VITEST: "true", [key]: "/custom/path" };

    expect(configure(env)).toBeDefined();
    expect(env[key]).toBe("/custom/path");
  });

  it("inherits configured paths without allocating another directory", () => {
    const env: NodeJS.ProcessEnv = { VITEST: "true" };
    configure(env);
    const inherited = { ...env };

    expect(configure(inherited)).toBeUndefined();
    expect(inherited).toStrictEqual(env);
  });
});

describe("the local Wrangler environment", () => {
  afterEach(tearDown);

  const checkout = "/repo/worktree";

  it("keeps dev & preview registry and log writes inside the checkout", () => {
    const env: NodeJS.ProcessEnv = {};
    configureLocalWranglerEnv(checkout, env);

    expect(env).toStrictEqual({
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

    expect(env).toStrictEqual({ VITEST: "true" });
  });
});

describe("platform proxy persistence", () => {
  afterEach(tearDown);

  it("gives a Playwright preview its own directory", () => {
    expect(
      resolvePlatformProxyPersistence({ MISTRIA_PREVIEW_PERSIST_DIR: "/preview/state" }),
    ).toStrictEqual({
      path: "/preview/state",
    });
  });

  it("uses Wrangler's default state directory for ordinary dev servers", () => {
    expect(resolvePlatformProxyPersistence({})).toBeUndefined();
  });
});
