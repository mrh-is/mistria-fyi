import { fileURLToPath } from "node:url";

import { svelteTesting } from "@testing-library/svelte/vite";
import type { UserConfig } from "vite";
import { configDefaults } from "vitest/config";

import { hasText } from "#lib/utils/has-text.ts";

import SharedClientSequencer from "./scripts/vitest-client-sequencer.js";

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

const test: UserConfig["test"] = {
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
};

export { libAlias, projectListingCacheDir, test };
