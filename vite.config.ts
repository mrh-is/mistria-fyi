import "#scripts/lib/require-pinned-node";
import { readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { sveltekit } from "@sveltejs/kit/vite";
import { vitePreprocess } from "@sveltejs/vite-plugin-svelte";
import tailwindcss from "@tailwindcss/vite";
import { svelteTesting } from "@testing-library/svelte/vite";
import { defineConfig, loadEnv } from "vite";
import { configDefaults } from "vitest/config";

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
import SharedClientSequencer from "./scripts/vitest-client-sequencer.js";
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

/**
 * Vite resolves `#lib/*` through the nearest package.json's `imports` field. For files under
 * `pipeline/`, that's `pipeline/package.json`, which has none, so map it explicitly (the pipeline's
 * tsconfig does the same for tsx). The plain-Node test projects don't extend this config, so they
 * repeat the alias.
 */
const libAlias = [
  { find: /^#lib\//u, replacement: `${fileURLToPath(new URL("src/lib", import.meta.url))}/` },
];

const sharedTestExcludes = [
  ...configDefaults.exclude,
  "**/.worktrees/**",
  "**/.claude/worktrees/**",
  "**/.pnpm-store/**",
];

/**
 * Per-test & per-hook timeout for every project. Vitest's 5 s default is tuned for an idle host;
 * under the full parallel suite, tests that finish in 1-4 s alone (the lint-ownership ESLint &
 * oxlint probes, content counters, animation-frame batching) overrun it, so a timeout reports host
 * load rather than a wrong result (#589). A genuine hang still fails, just 30 s later.
 */
const loadTolerantTimeoutMs = 30_000;
// Recover once from a CI flake; the timing reporter keeps every retry visible (#329).
const retry = hasText(process.env.CI) ? 1 : 0;

/**
 * The root test options a plain-Node project would otherwise inherit with `extends: true`. Those
 * projects skip the app's Vite plugins (SvelteKit, Tailwind, Wuchale), so they restate these.
 */
const plainNodeTestOptions = {
  hookTimeout: loadTolerantTimeoutMs,
  restoreMocks: true,
  retry,
  testTimeout: loadTolerantTimeoutMs,
  unstubEnvs: true,
  unstubGlobals: true,
};

/**
 * Files in a shared-registry project reuse one module graph per worker instead of re-importing
 * tracker data, names, & Svelte per file; that import & setup work was most of the app project's
 * time (#707). Spies, stubbed globals, & stubbed environment variables still reset per test, but a
 * module mock would leak into later files, so a file that mocks or resets modules must opt into
 * isolation with the `*.isolated.test.ts` (or `*.isolated.client.test.ts`) suffix; the pipeline
 * has no isolated project yet. `tests/vitest-isolation.test.ts` enforces that.
 */
const sharedRegistry = { isolate: false };

/** The happy-dom & Testing Library setup, shared by the `client` & `client-isolated` projects. */
const clientTestOptions = {
  environment: "happy-dom" as const,
  // Warm two-worker runs are faster with threads.
  pool: "threads" as const,
  setupFiles: [
    "./src/vitest-setup.ts",
    "./src/vitest-setup-app-state.ts",
    "./src/vitest-setup-names.ts",
  ],
};

const underVitest = process.env.VITEST === "true";

/**
 * CI's change detector sets these to "false" on pull requests that can't affect the relay or
 * `scripts/` tests (#328). Any other value, including unset, runs them, so local runs keep them.
 */
const relayChanged = process.env.VITEST_RELAY_CHANGED !== "false";
const scriptsChanged = process.env.VITEST_SCRIPTS_CHANGED !== "false";
const projectListingCacheDir = process.env.MISTRIA_VITEST_LIST_CACHE_DIR;
const plainNodeProject = { cacheDir: projectListingCacheDir, resolve: { alias: libAlias } };

/**
 * `scripts/` tests that load the browser suites' specs, fixtures, or app modules, so app & test
 * changes can break them. They run on every pull request.
 */
const alwaysRunScriptTests = [
  "scripts/playwright-satoshi.test.ts",
  "scripts/sprites/sprite-manifest.test.ts",
];

export default defineConfig(({ command }) => ({
  build: {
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
  },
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
    sveltekit({
      // Tests supply their own platform, so they skip the adapter. It writes the same file under
      // `.svelte-kit/` in every process, and concurrent test runs would read it half-written.
      adapter: underVitest
        ? undefined
        : withBarePathStubs(
            withHeadersFile(
              adapter({
                persistState: resolvePlatformProxyPersistence(),
              }),
              contentSecurityPolicy,
            ),
          ),
      appDir: APP_DIRECTORY,

      csp: { directives: contentSecurityPolicy },
      preprocess: vitePreprocess(),
      prerender: { entries: PRERENDER_ENTRIES },
      // Dev previews must fetch the current source, without a caching worker (#398).
      // Keep registration in every build, including local & branch previews.
      serviceWorker: { register: command === "build" },
      version: { name: getAppVersion(), pollInterval: 600_000 },
    }),
    {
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
    },
    localeNameChunksPlugin(),
    offlinePagePlugin(),
    licensesPlugin({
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
    }),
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
  server: {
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
  },
  test: {
    // Opt-in with `--coverage` (`pnpm run test:coverage`), so ordinary runs pay nothing. Scoped to
    // the domain logic, stores, & pipeline; reported, not gated.
    coverage: {
      exclude: ["**/*.test.ts", "**/*.test-harness.svelte", "pipeline/src/assets-test-setup.ts"],
      include: ["src/lib/engine/**/*.ts", "src/lib/stores/**/*.ts", "pipeline/src/**/*.ts"],
      provider: "v8",
      reporter: ["text-summary", "json-summary", "html"],
      reportsDirectory: "coverage",
    },
    // Persists module transforms under node_modules/.vitest-cache, so warm runs skip most of the
    // transform work. CI restores the directory with actions/cache.
    fsModuleCache: true,
    hookTimeout: loadTolerantTimeoutMs,
    // Every file gets its own module registry; spies and stubbed globals are restored per test.
    isolate: true,
    // Each project is a tier, split by what its tests need to run. `pnpm run test` runs every
    // project except `assets` & `saves`; see docs/development-workflow.md §4.
    projects: [
      {
        extends: true,
        test: {
          exclude: [
            ...sharedTestExcludes,
            "**/*.assets.test.ts",
            "**/*.saves.test.ts",
            "**/*.client.test.ts",
            "**/*.cold.test.ts",
            "**/*.isolated.test.ts",
          ],
          include: ["src/**/*.test.ts"],
          name: "app",
          setupFiles: ["./src/vitest-setup-app-state.ts", "./src/vitest-setup-names.ts"],
          ...sharedRegistry,
        },
      },
      {
        // The app project's environment, with a fresh module registry per file for tests that
        // mock or reset modules.
        extends: true,
        test: {
          exclude: sharedTestExcludes,
          include: ["src/**/*.isolated.test.ts"],
          name: "isolated",
          setupFiles: ["./src/vitest-setup-app-state.ts", "./src/vitest-setup-names.ts"],
        },
      },
      {
        // The data pipeline: plain Node without the app's plugins, the same environment as the
        // `assets` project.
        ...plainNodeProject,
        test: {
          ...plainNodeTestOptions,
          exclude: [...sharedTestExcludes, "**/*.assets.test.ts", "**/*.saves.test.ts"],
          include: ["pipeline/**/*.test.ts"],
          name: "pipeline",
          ...sharedRegistry,
        },
      },
      {
        // Build scripts, lint rules, & repo-level checks: plain Node without the app's plugins.
        ...plainNodeProject,
        test: {
          ...plainNodeTestOptions,
          // CLI exclusions are overridden by inline projects, so exclude here.
          exclude: [
            ...sharedTestExcludes,
            "**/*.assets.test.ts",
            "**/*.saves.test.ts",
            "**/*.isolated.test.ts",
          ],
          include: [
            "eslint-rules/**/*.test.ts",
            ...(scriptsChanged ? ["scripts/**/*.test.ts"] : alwaysRunScriptTests),
            "tests/**/*.test.ts",
            ...(relayChanged ? ["relay/**/*.test.ts"] : []),
          ],
          name: "node",
          ...sharedRegistry,
        },
      },
      {
        // The `node` project's environment, with a fresh module registry per file for tests that
        // mock or reset modules.
        ...plainNodeProject,
        test: {
          ...plainNodeTestOptions,
          exclude: sharedTestExcludes,
          include: [
            "eslint-rules/**/*.isolated.test.ts",
            ...(scriptsChanged ? ["scripts/**/*.isolated.test.ts"] : []),
            "tests/**/*.isolated.test.ts",
          ],
          name: "node-isolated",
        },
      },
      {
        extends: true,
        test: {
          // Cold-start tests own their name-cache initialization and skip all preload setup.
          // Other files, including tests that mock shared packages, use the isolated app project.
          exclude: sharedTestExcludes,
          include: ["src/**/*.cold.test.ts"],
          name: "cold",
        },
      },
      {
        extends: true,
        plugins: [svelteTesting({ autoCleanup: false })],
        test: {
          ...clientTestOptions,
          exclude: [...sharedTestExcludes, "**/*.isolated.client.test.ts"],
          include: ["src/**/*.client.test.ts"],
          name: "client",
          setupFiles: [...clientTestOptions.setupFiles, "./src/vitest-setup-client-state.ts"],
          ...sharedRegistry,
        },
      },
      {
        extends: true,
        plugins: [svelteTesting()],
        test: {
          ...clientTestOptions,
          exclude: sharedTestExcludes,
          include: ["src/**/*.isolated.client.test.ts"],
          name: "client-isolated",
        },
      },
      {
        // Needs the installed game assets, so CI never runs it; `pnpm run test` excludes it.
        ...plainNodeProject,
        test: {
          ...plainNodeTestOptions,
          exclude: sharedTestExcludes,
          globalSetup: ["pipeline/src/assets-test-setup.ts"],
          include: ["**/*.assets.test.ts"],
          name: "assets",
        },
      },
      {
        // Needs the real saves (pipeline/input/vX.Y.Z/save/), which are private. Locally they come
        // from the local game files; CI fetches them from R2. `pnpm run test` excludes it.
        ...plainNodeProject,
        test: {
          ...plainNodeTestOptions,
          exclude: sharedTestExcludes,
          include: ["**/*.saves.test.ts"],
          name: "saves",
        },
      },
    ],
    restoreMocks: true,
    retry,
    // Outside CI, the CLI can select Vitest’s built-in shuffle sequencer.
    sequence: { sequencer: hasText(process.env.CI) ? SharedClientSequencer : undefined },
    testTimeout: loadTolerantTimeoutMs,
    unstubEnvs: true,
    unstubGlobals: true,
  },
}));
