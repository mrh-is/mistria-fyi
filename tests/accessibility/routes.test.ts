import { readdirSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { toPosixPath } from "#scripts/lib/paths";

import { accessibilityRoutes } from "./routes.js";

/** Developer-only tools that ship no user-facing page, so the browser suites skip them. */
const EXCLUDED_PREFIXES = ["/dev/"];

/** Public paths derived from `src/routes`: every `+page.svelte` or `+page.ts`, minus route groups. */
const applicationRoutes = (): string[] => {
  const paths = new Set<string>();
  const pageFiles = readdirSync("src/routes", { recursive: true, withFileTypes: true }).filter(
    (entry) => entry.isFile() && /^\+page\.(?:svelte|ts)$/u.test(entry.name),
  );
  for (const entry of pageFiles) {
    const segments = toPosixPath(entry.parentPath)
      .replace(/^src\/routes\/?/u, "")
      .split("/")
      .filter((segment) => segment !== "" && !/^\(.*\)$/u.test(segment));
    paths.add(`/${segments.join("/")}`);
  }
  return [...paths]
    .filter((path) => !EXCLUDED_PREFIXES.some((prefix) => path.startsWith(prefix)))
    .toSorted();
};

describe("accessibility route list", () => {
  it("covers every page under src/routes and nothing else", () => {
    expect(accessibilityRoutes.map((route) => route.path).toSorted()).toStrictEqual(
      applicationRoutes(),
    );
  });
});
