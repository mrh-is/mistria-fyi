import { readFile, readdir } from "node:fs/promises";

import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import type { V4ModuleDefinition, V4SharedOptions, V4WorkerOptions } from "miniflare";
import ts from "typescript";

const TEST_ADMIN = "placeholder-admin-token-for-local-tests";
const TEST_ORIGIN = "https://relay.mistria.fyi";

/** The Worker's modules, entry first: every file here except the tests & this one. */
const relayModuleNames = async (): Promise<string[]> => {
  const files = await readdir(new URL(".", import.meta.url));
  const names = files
    .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"))
    .map((file) => file.slice(0, -".ts".length));
  return ["worker", ...names.filter((name) => name !== "worker" && name !== "test-runtime")];
};

/** The Worker's modules, transpiled. `suffixes` adds test code to the end of a module, by name. */
const relayTestModules = async (
  suffixes: Partial<Record<string, string>> = {},
): Promise<V4ModuleDefinition[]> => {
  const names = await relayModuleNames();
  return Promise.all(
    names.map(async (name) => {
      const source = await readFile(new URL(`${name}.ts`, import.meta.url), "utf8");
      const { outputText } = ts.transpileModule(source, {
        compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2024 },
      });
      return {
        contents: outputText + (suffixes[name] ?? ""),
        path: `${name}.js`,
        type: "ESModule",
      };
    }),
  );
};

const relayTestRuntime = (
  modules: V4ModuleDefinition[],
  options: Pick<V4SharedOptions, "resourcePersistencePath"> &
    Pick<V4WorkerOptions, "durableObjects" | "outboundService"> = {},
): Miniflare =>
  new Miniflare(
    convertV4MiniflareOptions({
      bindings: {
        ADMIN_TOKEN: TEST_ADMIN,
        IP_RATE_SECRET: "placeholder-rate-secret-for-local-tests",
        TURNSTILE_HOSTNAME: "mistria.fyi",
        TURNSTILE_SECRET: "placeholder-turnstile-secret",
      },
      cf: false,
      compatibilityDate: "2026-10-26",
      durableObjects: {
        CONTROL: { className: "RelayControl", useSQLite: true },
        MAILBOXES: { className: "Mailbox", useSQLite: true },
      },
      modules,
      outboundService: () =>
        Response.json({ action: "sync-create", hostname: "mistria.fyi", success: true }),
      ratelimits: {
        CREATE_RATE: { namespace_id: "132", simple: { limit: 3, period: 60 } },
        READ_RATE: { namespace_id: "133", simple: { limit: 60, period: 60 } },
      },
      ...options,
    }),
  );

/** The real client transport, with the address Cloudflare would add at the edge. */
const relayTestFetch =
  (runtime: Miniflare, ip: string): typeof fetch =>
  async (input, init) => {
    const request = new Request(input, init);
    request.headers.set("CF-Connecting-IP", ip);
    const response = await runtime.dispatchFetch(request.url, {
      body: request.body === null ? undefined : await request.arrayBuffer(),
      headers: request.headers,
      method: request.method,
      signal: request.signal,
    } as Parameters<Miniflare["dispatchFetch"]>[1]);
    return response as unknown as Response;
  };

export { relayTestFetch, relayTestModules, relayTestRuntime, TEST_ADMIN, TEST_ORIGIN };
