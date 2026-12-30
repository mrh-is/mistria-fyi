import { describe, expect, it } from "vitest";

import { runNode } from "./run-node.js";

describe("the Vite config's dependencies", () => {
  it("keeps generated modules out of the dev config's restart dependencies", async () => {
    const stdout = await runNode(
      [
        "--input-type=module",
        "-e",
        `import { resolveConfig } from "vite";
       const config = await resolveConfig({}, "serve");
       console.log(JSON.stringify(config.configFileDependencies));`,
      ],
      { cwd: new URL("..", import.meta.url) },
    );
    const dependencies = JSON.parse(stdout.trim()) as string[];

    expect(dependencies.some((file) => file.endsWith("/vite.config.ts"))).toBe(true);
    expect(dependencies.some((file) => file.endsWith("/i18n/bare-path-stub.ts"))).toBe(true);
    expect(
      dependencies.filter((file) => /\/(?:i18n\/catalogs\/\.wuchale|\.svelte-kit)\//u.test(file)),
    ).toStrictEqual([]);
  });

  it("disables automatic dependency discovery only for dev SSR", async () => {
    const stdout = await runNode(
      [
        "--input-type=module",
        "-e",
        `import { resolveConfig } from "vite";
       const { environments: { client, ssr } } = await resolveConfig({}, "serve");
       console.log(JSON.stringify({
         clientNoDiscovery: client.optimizeDeps.noDiscovery,
         ssrNoDiscovery: ssr.optimizeDeps.noDiscovery,
       }));`,
      ],
      { cwd: new URL("..", import.meta.url) },
    );

    expect(JSON.parse(stdout.trim())).toStrictEqual({
      clientNoDiscovery: false,
      ssrNoDiscovery: true,
    });
  });
});
