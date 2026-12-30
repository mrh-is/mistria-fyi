import "#scripts/lib/require-pinned-node";
import { readFileSync, rmSync } from "node:fs";
import path from "node:path";

import { sveltekit } from "@sveltejs/kit/vite";
import { vitePreprocess } from "@sveltejs/vite-plugin-svelte";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, loadEnv } from "vite";
import type { ConfigEnv, Plugin, UserConfig } from "vite";

import { hasText } from "#lib/utils/has-text.ts";

import { getAppVersion } from "./scripts/app-version.js";
import {
  aboutMetadataFile,
  aboutSvelteFiles,
  acquisitionFiles,
  errorMetadataFile,
  errorSvelteFile,
  routeMetadataFiles,
  sharedLocaleFiles,
  sharedScriptFiles,
} from "./scripts/lib/wuchale-source-files.js";
import { previewWatchdogPlugin } from "./scripts/vite-preview-watchdog.js";
import { uncachedPreviewPlugin } from "./scripts/vite-uncached-preview.js";
import { wuchaleForVite } from "./scripts/vite-wuchale.js";
import { svelteCssCachePlugin } from "./scripts/vitest-svelte-css-cache.js";
import {
  configureLocalWranglerEnv,
  configureVitestWranglerEnv,
  resolvePlatformProxyPersistence,
} from "./scripts/vitest-wrangler-env.js";
import { resolveSpriteAssetBase } from "./src/lib/asset-origin.js";
import { withBarePathStubs } from "./src/lib/build/bare-path-stubs.js";
import { withHeadersFile } from "./src/lib/build/headers-file.js";
import { licensesPlugin, noticeBlock } from "./src/lib/build/licenses.js";
import { localeNameChunksPlugin } from "./src/lib/build/locale-name-chunks.js";
import { offlinePagePlugin } from "./src/lib/build/offline-page.js";
import { PRERENDER_ENTRIES } from "./src/lib/i18n/prerender-entries.js";
import { APP_DIRECTORY } from "./src/lib/pwa/config.js";
import { cspDirectives } from "./src/lib/security/csp-directives.js";
import { libAlias, projectListingCacheDir, test } from "./vite.config.vitest.js";

const DEFAULT_DEV_PORT = 5173;

configureLocalWranglerEnv(import.meta.dirname);
const wranglerTestDirectory = configureVitestWranglerEnv();
if (hasText(wranglerTestDirectory)) {
  process.once("exit", () => {
    rmSync(wranglerTestDirectory, { force: true, recursive: true });
  });
}
// Wrangler resolves its log path at import time. A dynamic import also preserves this ordering
// when Vite bundles the config; a static adapter import would run before the setup above.
const { default: adapter } = await import("@sveltejs/adapter-cloudflare");

/**
 * Where sprites load from: production, or a `PUBLIC_ASSET_ORIGIN` override (shell, `.env`, or
 * `.env.local`) for testing unuploaded sprites locally. It's read here, once, so the sprite URLs
 * and both copies of the CSP agree. Vite no longer exposes `PUBLIC_*` variables to the client.
 */
const spriteAssetBase = resolveSpriteAssetBase(
  // An empty mode skips the mode-specific `.env.<mode>` files: the override doesn't vary by mode.
  loadEnv("", import.meta.dirname, "PUBLIC_ASSET_ORIGIN").PUBLIC_ASSET_ORIGIN,
);
const contentSecurityPolicy = cspDirectives(spriteAssetBase);

/**
 * Whether this is a Workers Builds build of the production branch. Workers Builds sets
 * `WORKERS_CI_BRANCH` in the build environment only, so it's fixed here: anything else (previews,
 * local builds, dev, & tests) runs feedback as a dry run. `cf previews deploy` marks its builds, so
 * a Preview of `main` is a dry run too.
 */
const isProductionDeployment =
  process.env.WORKERS_CI_BRANCH === "main" && process.env.CLOUDFLARE_PREVIEW_BUILD !== "true";

const underVitest = process.env.VITEST === "true";

const build: UserConfig["build"] = {
  // `tracker-data.json` is the largest chunk: ~844 kB minified, ~75 kB gzipped as of the 1.0.5
  // data. Lazy-loading isn't viable because the user-state store and engine layer import it
  // synchronously at initialization; Vite emits it as a JSON.parse() string, the cheapest form
  // to parse. Nothing in the browser or service worker caps chunk size, so this is a tripwire:
  // it sits ~100 kB above the data so a data update that grows it markedly (the way names did
  // before they moved to per-locale chunks) triggers a fresh look instead of silently shipping.
  chunkSizeWarningLimit: 950,
  rolldownOptions: {
    output: {
      codeSplitting: {
        groups: [
          // Keep the data in a chunk of its own. Otherwise it shares one with whatever library
          // code every route also imports, so a game-data update re-downloads that code and a
          // dependency bump re-downloads the data.
          { name: "tracker-data", test: /\/src\/lib\/data\/tracker-data\.json$/u },
        ],
      },
    },
  },
};

const cloudflareAdapter = () => {
  const base = adapter({ persistState: resolvePlatformProxyPersistence() });
  return withBarePathStubs(withHeadersFile(base, contentSecurityPolicy));
};

const appPlugins = (command: ConfigEnv["command"]) =>
  sveltekit({
    // Tests supply their own platform, so they skip the adapter. It writes the same file under
    // `.svelte-kit/` in every process, and concurrent test runs would read it half-written.
    adapter: underVitest ? undefined : cloudflareAdapter(),
    appDir: APP_DIRECTORY,

    csp: { directives: contentSecurityPolicy },
    preprocess: vitePreprocess(),
    prerender: { entries: PRERENDER_ENTRIES },
    // Dev previews must fetch the current source, without a caching worker (#398).
    // Keep registration in every build, including local & branch previews.
    serviceWorker: { register: command === "build" },
    version: { name: getAppVersion(), pollInterval: 600_000 },
  });

const licenses = licensesPlugin({
  stylesheets: ["src/app.css"],
  vendored: [
    {
      declared: "MIT",
      licenseText: () =>
        noticeBlock(
          readFileSync(path.join(import.meta.dirname, "THIRD-PARTY-NOTICES.md"), "utf8"),
          "## Wuchale runtime",
        ),
      name: "Wuchale runtime notice",
      prefix: "src/lib/i18n/catalogs/.wuchale/",
    },
    {
      declared: "MIT",
      licenseText: () =>
        noticeBlock(
          readFileSync(path.join(import.meta.dirname, "THIRD-PARTY-NOTICES.md"), "utf8"),
          "## Vendored UI components",
        ),
      name: "shadcn-svelte (src/lib/components/ui)",
      prefix: "src/lib/components/ui/",
    },
  ],
});

const devSsrDependencies: Plugin = {
  apply: "serve",
  configEnvironment(name) {
    if (name !== "ssr") {
      return;
    }
    // Cloudflare enables automatic discovery. Pre-bundling newly discovered dependencies
    // can split SvelteKit's request store and Svelte's component context across copies (#751).
    return { optimizeDeps: { noDiscovery: true } };
  },
  name: "mistria:dev-ssr-dependencies",
};

const server: UserConfig["server"] = {
  // Claude Code's preview tool sets PORT when 5173 is already bound by another worktree's dev
  // server (`autoPort` in .claude/launch.json). Vite ignores PORT on its own, so read it here
  // and bind strictly so the server never drifts from the tab Claude opened.
  port: Number(process.env.PORT) || DEFAULT_DEV_PORT,
  strictPort: Boolean(process.env.PORT),
  watch: {
    // Miniflare (the adapter's platform proxy) writes its SQLite state under `.cloudflare/`
    // & `.wrangler/` as the dev server starts. These writes aren't source edits.
    ignored: ["**/.cloudflare/**", "**/.wrangler/**"],
  },
};

export default defineConfig(({ command }) => ({
  build,
  cacheDir: projectListingCacheDir,
  define: {
    PRODUCTION_DEPLOYMENT: JSON.stringify(isProductionDeployment),
    SPRITE_ASSET_BASE: JSON.stringify(spriteAssetBase),
  },
  plugins: [
    wuchaleForVite(
      path.join(import.meta.dirname, "wuchale.config.ts"),
      command === "build" || underVitest,
    ),
    previewWatchdogPlugin(),
    uncachedPreviewPlugin(),
    tailwindcss(),
    appPlugins(command),
    devSsrDependencies,
    localeNameChunksPlugin(),
    offlinePagePlugin(),
    licenses,
    svelteCssCachePlugin([
      aboutMetadataFile,
      ...aboutSvelteFiles,
      ...acquisitionFiles,
      errorMetadataFile,
      errorSvelteFile,
      ...routeMetadataFiles,
      ...sharedLocaleFiles,
      ...sharedScriptFiles,
      "scripts/lib/offline-copy.ts",
    ]),
  ],
  resolve: {
    alias: underVitest
      ? [
          ...libAlias,
          {
            find: "cloudflare:workers",
            replacement: path.join(import.meta.dirname, "src/vitest-cloudflare-workers.ts"),
          },
        ]
      : libAlias,
  },
  server,
  test,
}));
