// Verifies that the production build's static files never invoke the Worker script. Cloudflare
// serves an asset before the script unless `assets.runWorkerFirst` covers its path, so this reads
// the built Worker config, walks the built assets, and proves no asset is covered. It also pins the
// not-found setting: without it, every unknown URL would run the script.
import "#scripts/lib/require-pinned-node";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { WORKER_OUTPUT } from "#scripts/lib/build-output";
import { arrayOf, object, optional, parseJson, string } from "#scripts/lib/check-json";
import type { Check } from "#scripts/lib/check-json";
import { toPosixPath } from "#scripts/lib/paths";

const MAX_LISTED_ASSETS = 20;

const WORKER_DIR = path.join(import.meta.dirname, "..", WORKER_OUTPUT);

/** Files in the assets directory that configure Cloudflare or answer unknown URLs. */
const INTERNAL_FILES = new Set(["404.html", ".assetsignore", "_headers", "_redirects"]);

/** `assets.runWorkerFirst`: every path, no path, or patterns, where `!` marks an exception. */
type RunWorkerFirst = boolean | readonly string[];

interface WorkerConfig {
  readonly assets?: {
    readonly notFoundHandling?: string;
    readonly runWorkerFirst?: RunWorkerFirst;
  };
}

const runWorkerFirst: Check<RunWorkerFirst> = (value, location) =>
  typeof value === "boolean" ? value : arrayOf(string)(value, location);

const workerAssets = object<NonNullable<WorkerConfig["assets"]>>({
  notFoundHandling: optional(string),
  runWorkerFirst: optional(runWorkerFirst),
});

const workerConfig = object<WorkerConfig>({ assets: optional(workerAssets) });

interface RoutesReport {
  readonly assetCount: number;
  readonly notFoundHandling: string | undefined;
  /** URL paths of static assets that would invoke the Worker script. */
  readonly workerFirstAssets: readonly string[];
}

/** The path Cloudflare serves an asset at: `/en/data.html` at `/en/data`, `/a/index.html` at `/a`. */
const servedPath = (asset: string): string => {
  if (!asset.endsWith(".html")) {
    return asset;
  }
  const directory = path.posix.dirname(asset);
  const name = path.posix.basename(asset, ".html");
  return name === "index" ? directory : path.posix.join(directory, name);
};

const checkRoutes = async (workerDir = WORKER_DIR): Promise<RoutesReport> => {
  const raw = await readFile(path.join(workerDir, "worker.config.json"), "utf8");
  const { assets: config } = parseJson(raw, "worker.config.json", workerConfig);
  const assets = await listStaticAssets(path.join(workerDir, "assets"));
  return {
    assetCount: assets.length,
    notFoundHandling: config?.notFoundHandling,
    workerFirstAssets: assets.filter((asset) =>
      isWorkerFirst(config?.runWorkerFirst ?? false, servedPath(asset)),
    ),
  };
};

const isWorkerFirst = (rules: RunWorkerFirst, urlPath: string): boolean => {
  if (typeof rules === "boolean") {
    return rules;
  }
  const excluded = rules.some(
    (rule) => rule.startsWith("!") && matchesRoute(rule.slice(1), urlPath),
  );
  return !excluded && rules.some((rule) => !rule.startsWith("!") && matchesRoute(rule, urlPath));
};

/**
 * Cloudflare route patterns support a `*` splat that matches any character sequence, including `/`,
 * so `/sprites/*` covers the whole directory tree.
 */
const matchesRoute = (pattern: string, urlPath: string): boolean => {
  const source = pattern
    .split("*")
    .map((part) => escapeRegExp(part))
    .join(".*");
  return new RegExp(`^${source}$`, "u").test(urlPath);
};

const escapeRegExp = (value: string): string =>
  value.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`);

const listStaticAssets = async (assetsDir: string): Promise<string[]> => {
  const entries = await readdir(assetsDir, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(assetsDir, path.join(entry.parentPath, entry.name)))
    .filter((relative) => !INTERNAL_FILES.has(relative))
    .map((relative) => `/${toPosixPath(relative)}`)
    .toSorted();
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { assetCount, notFoundHandling, workerFirstAssets } = await checkRoutes();
  let failed = false;
  if (assetCount === 0) {
    console.error("The build holds no static assets.");
    failed = true;
  }
  if (notFoundHandling !== "404-page") {
    console.error(
      `assets.notFoundHandling is ${JSON.stringify(notFoundHandling)}; it must be "404-page", or unknown URLs invoke the Worker.`,
    );
    failed = true;
  }
  if (workerFirstAssets.length > 0) {
    console.error(
      `${workerFirstAssets.length} static asset(s) would invoke the Worker instead of being served directly:`,
    );
    for (const asset of workerFirstAssets.slice(0, MAX_LISTED_ASSETS)) {
      console.error(`  ${asset}`);
    }
    if (workerFirstAssets.length > MAX_LISTED_ASSETS) {
      console.error(`  … and ${workerFirstAssets.length - MAX_LISTED_ASSETS} more`);
    }
    failed = true;
  }
  if (failed) {
    process.exitCode = 1;
  } else {
    console.log(`All ${assetCount} static assets are served without invoking the Worker.`);
  }
}

export { checkRoutes, isWorkerFirst, matchesRoute, servedPath };
export type { RoutesReport };
