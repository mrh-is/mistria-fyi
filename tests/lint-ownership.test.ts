import { spawnSync } from "node:child_process";
import type { SpawnSyncOptionsWithStringEncoding } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { basename, posix } from "node:path";

// Pins which linter owns which surface (docs/development-workflow.md#tool-ownership). Each probe
// breaks the same rules on purpose: an untyped oxlint rule (`no-debugger`), two type-aware oxlint
// rules, and, in the template, an ESLint rule.
//
// The `.svelte` expectation records a known gap: tsgolint doesn't read `.svelte` files, so typed
// rules skip their `<script>` blocks. When this test fails because that rule starts firing there,
// tsgolint has gained Svelte support; revisit the oxlint/ESLint boundary.
//
// oxfmt formats `.svelte` files only when `oxfmt.config.ts` enables its `svelte` option; without it,
// `oxfmt --check` skips them silently. The last test catches that.
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

import { sourceFilenameOffenders } from "./source-filenames.js";

const probeScript = [
  "debugger;",
  "Promise.resolve(1);",
  'function selectSide(side: "left" | "right"): void {',
  "  switch (side) {",
  '    case "left":',
  "      return;",
  "  }",
  "}",
  'selectSide("right");',
].join("\n");
const probes = {
  "probe.svelte": `<script lang="ts">\n${probeScript}\n</script>\n\n<a href="/about">About</a>\n`,
  "probe.svelte.ts": `${probeScript}\nexport const counts = new Map<string, number>();\ncounts.set("a", 1);\nsetImmediate(selectSide);\n`,
  "probe.ts": probeScript,
};

/**
 * Runs an oxc CLI through Node. `node_modules/.bin` holds shell shims (`.CMD` on Windows) that
 * `spawnSync` can't execute without a shell there.
 */
const oxc = (
  tool: "oxfmt" | "oxlint",
  args: string[],
  options: SpawnSyncOptionsWithStringEncoding,
) => spawnSync(process.execPath, [`node_modules/${tool}/bin/${tool}`, ...args], options);

interface OxlintReport {
  diagnostics: { code: string; filename: string }[];
}

const oxlintRules = (directory: string): Map<string, Set<string>> => {
  const { stdout } = oxc(
    "oxlint",
    ["--type-aware", "--disable-nested-config", "--format", "json", directory],
    // Oxlint exits nonzero because the probes have errors; the report is still on stdout.
    { encoding: "utf8" },
  );
  const report = JSON.parse(stdout) as OxlintReport;
  const rules = new Map<string, Set<string>>();
  for (const { code, filename } of report.diagnostics) {
    const file = basename(filename);
    rules.set(file, (rules.get(file) ?? new Set()).add(code));
  }
  return rules;
};

const eslintRules = async (directory: string, file: string): Promise<string[]> => {
  const results = await new ESLint().lintFiles([posix.join(directory, file)]);
  return results
    .flatMap((result) => result.messages)
    .map((message) => message.ruleId ?? "")
    .toSorted();
};

/** Lints the probes with the real configs. They exist only meanwhile, so `pnpm run lint` can pass. */
const lintProbes = async () => {
  const directory = `tests/lint-probe-${randomUUID()}`;
  await mkdir(directory);
  try {
    await Promise.all(
      Object.entries(probes).map(([file, source]) =>
        writeFile(posix.join(directory, file), source),
      ),
    );
    return {
      eslint: {
        svelte: await eslintRules(directory, "probe.svelte"),
      },
      oxlint: oxlintRules(directory),
    };
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
};

describe("lint tool ownership", async () => {
  const { eslint, oxlint } = await lintProbes();
  const untyped = "eslint(no-debugger)";
  const typed = ["typescript(no-floating-promises)", "typescript(switch-exhaustiveness-check)"];

  it.each(["probe.ts", "probe.svelte.ts"])("oxlint runs untyped & typed rules on %s", (file) => {
    expect(oxlint.get(file)).toContain(untyped);

    for (const rule of typed) {
      expect(oxlint.get(file)).toContain(rule);
    }
  });

  it("oxlint runs untyped rules, but not typed rules, in .svelte <script> blocks", () => {
    expect(oxlint.get("probe.svelte")).toContain(untyped);

    for (const rule of typed) {
      expect(oxlint.get("probe.svelte")).not.toContain(rule);
    }
  });

  it("gives Svelte template rules to ESLint", () => {
    expect(eslint.svelte).toStrictEqual(["local/no-raw-internal-href"]);
  });

  it("oxfmt formats .svelte files", () => {
    const { stdout } = oxc("oxfmt", ["--stdin-filepath", "src/lib/components/probe.svelte"], {
      encoding: "utf8",
      input: "<script lang=\"ts\">\n  import x from './x.js';\n</script>\n",
    });

    expect(stdout).toContain('import x from "./x.js";');
  });

  it("oxlint runs the Svelte plugin on .svelte.ts files", () => {
    expect(oxlint.get("probe.svelte.ts")).toContain("svelte(prefer-svelte-reactivity)");
  });

  it("oxlint rejects Node globals in .svelte.ts files", () => {
    expect(oxlint.get("probe.svelte.ts")).toContain("eslint(no-restricted-globals)");
    expect(oxlint.get("probe.ts")).not.toContain("eslint(no-restricted-globals)");
  });
});

const prepareEngineProbePaths = async () => {
  // Use real engine paths so the production override, not a copied rule, selects the probes.
  const probeStem = `lint-probe-${randomUUID()}`;
  const nestedDirectory = posix.join("src/lib/engine", probeStem);
  const rootProbe = posix.join("src/lib/engine", `${probeStem}.ts`);
  // `/` separators, matching how oxlint reports the paths it was given.
  const nestedProbe = posix.join(nestedDirectory, "probe.ts");
  await mkdir(nestedDirectory);
  return { nestedDirectory, nestedProbe, rootProbe };
};

const writeEngineImportProbes = async (rootProbe: string, nestedProbe: string) => {
  await writeFile(
    rootProbe,
    [
      'import type { AliasStore } from "#lib/stores/probe.js";',
      'import type { AliasComponent } from "#lib/components/probe.js";',
      'import type { AliasProgress } from "#lib/progress/probe.js";',
      'import type { RelativeStore } from "../stores/probe.js";',
      'import type { RelativeComponent } from "../components/probe.js";',
      'import type { RelativeProgress } from "../progress/probe.js";',
      'import type { Domain } from "../types/probe.js";',
      "export type Probe = AliasStore | AliasComponent | AliasProgress | RelativeStore | RelativeComponent | RelativeProgress | Domain;",
    ].join("\n"),
  );
  await writeFile(
    nestedProbe,
    [
      'import type { Store } from "../../stores/probe.js";',
      'import type { Component } from "../../components/probe.js";',
      'import type { Progress } from "../../progress/probe.js";',
      'import type { Domain } from "../../types/probe.js";',
      "export type Probe = Store | Component | Progress | Domain;",
    ].join("\n"),
  );
};

const lintEngineImportProbes = (rootProbe: string, nestedProbe: string) => {
  const result = oxc(
    "oxlint",
    ["--config", "oxlint.config.ts", "--format", "json", rootProbe, nestedProbe],
    { encoding: "utf8" },
  );

  expect(result.error).toBeUndefined();

  const report = JSON.parse(result.stdout) as OxlintReport;
  const restricted = report.diagnostics.filter(
    ({ code }) => code === "eslint(no-restricted-imports)",
  );
  return { restricted, result };
};

describe("engine import boundary", () => {
  it("rejects store & component type imports through aliases and repeated parent segments", async () => {
    const { nestedDirectory, rootProbe, nestedProbe } = await prepareEngineProbePaths();
    try {
      await writeEngineImportProbes(rootProbe, nestedProbe);

      // Run the filename scan before cleanup, forcing the overlap from concurrent test runs.
      expect(sourceFilenameOffenders("src/lib/engine")).toStrictEqual([]);

      const { result, restricted } = lintEngineImportProbes(rootProbe, nestedProbe);

      expect(restricted.filter(({ filename }) => filename === rootProbe)).toHaveLength(6);
      expect(restricted.filter(({ filename }) => filename === nestedProbe)).toHaveLength(3);
      expect(result.status).toBe(1);
    } finally {
      await rm(rootProbe, { force: true });
      await rm(nestedDirectory, { force: true, recursive: true });
    }
  });
});

const prepareSyncProbePaths = async () => {
  const probeStem = `lint-probe-${randomUUID()}`;
  const directory = posix.join("src/lib/sync", probeStem);
  const blocked = posix.join(directory, "blocked.ts");
  const allowed = posix.join(directory, "allowed.ts");
  const blockedTest = posix.join(directory, "blocked.test.ts");
  await mkdir(directory);
  return { allowed, blocked, blockedTest, directory };
};

const writeSyncImportProbes = async (blocked: string, blockedTest: string, allowed: string) => {
  const storeImports = [
    'import type { AliasStore } from "#lib/stores/probe.js";',
    'import type { RelativeStore } from "../../stores/probe.js";',
    "",
    "export type Probe = AliasStore | RelativeStore;",
  ].join("\n");
  await writeFile(blocked, storeImports);
  await writeFile(blockedTest, storeImports);
  await writeFile(
    allowed,
    [
      'import type { Feature } from "#lib/progress/probe.js";',
      "",
      "export type Probe = Feature;",
    ].join("\n"),
  );
};

const lintSyncImportProbes = (allowed: string, blocked: string, blockedTest: string) => {
  const result = oxc(
    "oxlint",
    ["--config", "oxlint.config.ts", "--format", "json", allowed, blocked, blockedTest],
    { encoding: "utf8" },
  );

  expect(result.error).toBeUndefined();

  const restricted = (JSON.parse(result.stdout) as OxlintReport).diagnostics.filter(
    ({ code }) => code === "eslint(no-restricted-imports)",
  );
  return { restricted, result };
};

describe("sync import boundary", () => {
  it("rejects direct stores in sync code & tests while accepting progress facades", async () => {
    const { directory, blocked, allowed, blockedTest } = await prepareSyncProbePaths();
    try {
      await writeSyncImportProbes(blocked, blockedTest, allowed);
      const { result, restricted } = lintSyncImportProbes(allowed, blocked, blockedTest);

      expect(restricted.filter(({ filename }) => filename === blocked)).toHaveLength(2);
      expect(restricted.filter(({ filename }) => filename === blockedTest)).toHaveLength(2);
      expect(restricted.filter(({ filename }) => filename === allowed)).toStrictEqual([]);
      expect(result.status).toBe(1);
    } finally {
      await rm(directory, { force: true, recursive: true });
    }
  });
});

const lintUtilsImportProbe = (probe: string) => {
  const result = oxc("oxlint", ["--config", "oxlint.config.ts", "--format", "json", probe], {
    encoding: "utf8",
  });

  expect(result.error).toBeUndefined();

  const report = JSON.parse(result.stdout) as OxlintReport;
  const restricted = report.diagnostics.filter(
    ({ code }) => code === "eslint(no-restricted-imports)",
  );
  return { restricted, result };
};

describe("utils import boundary", () => {
  it("rejects imports from the layers built on utils", async () => {
    // Use a real utils path so the production override, not a copied rule, selects the probe.
    const probe = `src/lib/utils/lint-probe-${process.pid}.ts`;
    const layers = [
      "components",
      "stores",
      "progress",
      "controllers",
      "effects",
      "sources",
      "pwa",
      "presentation",
    ];
    try {
      await writeFile(
        probe,
        [
          ...layers.map(
            (layer, index) => `import type { T${index} } from "#lib/${layer}/probe.js";`,
          ),
          'import type { Relative } from "../stores/probe.js";',
          'import type { Sibling } from "#lib/utils/probe.js";',
          'import type { Data } from "#lib/data/probe.js";',
          `export type Probe = ${layers.map((_value, index) => `T${index}`).join(" | ")} | Relative | Sibling | Data;`,
        ].join("\n"),
      );
      const { result, restricted } = lintUtilsImportProbe(probe);

      expect(restricted).toHaveLength(layers.length + 1);
      expect(result.status).toBe(1);
    } finally {
      await rm(probe, { force: true });
    }
  });
});
