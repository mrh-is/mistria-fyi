// Pins which linter owns which surface (docs/development-workflow.md#tool-ownership). Each probe in
// tests/lint-probes/ breaks the same rules on purpose: an untyped oxlint rule (`no-debugger`),
// two type-aware oxlint rules, and, in the template, two ESLint rules.
//
// The `.svelte` expectation records a known gap: tsgolint doesn't read `.svelte` files, so typed
// rules skip their `<script>` blocks. When this test fails because that rule starts firing there,
// tsgolint has gained Svelte support; revisit the oxlint/ESLint boundary.
//
// oxfmt formats `.svelte` files only when `.oxfmtrc.json` enables its `svelte` option; without it,
// `oxfmt --check` skips them silently. The last test catches that.
import { ESLint } from "eslint";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { basename, join, posix } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

import { sourceFilenameOffenders } from "./source-filenames.js";

import type { SpawnSyncOptionsWithStringEncoding } from "node:child_process";

const probeDirectory = "tests/lint-probes";

/**
 * Runs an oxc CLI through Node. `node_modules/.bin` holds shell shims (`.CMD` on Windows) that
 * `spawnSync` can't execute without a shell there.
 */
function oxc(
  tool: "oxfmt" | "oxlint",
  args: string[],
  options: SpawnSyncOptionsWithStringEncoding,
) {
  return spawnSync(process.execPath, [`node_modules/${tool}/bin/${tool}`, ...args], options);
}

interface OxlintReport {
  diagnostics: { code: string; filename: string }[];
}

function oxlintRules(): Map<string, Set<string>> {
  const { stdout } = oxc(
    "oxlint",
    [
      "--type-aware",
      "--disable-nested-config",
      "--config",
      join(probeDirectory, "oxlintrc.probe.json"),
      "--format",
      "json",
      probeDirectory,
    ],
    // oxlint exits nonzero because the probes have errors; the report is still on stdout.
    { encoding: "utf8" },
  );
  const report = JSON.parse(stdout) as OxlintReport;
  const rules = new Map<string, Set<string>>();
  for (const { code, filename } of report.diagnostics) {
    const file = basename(filename);
    rules.set(file, (rules.get(file) ?? new Set()).add(code));
  }
  return rules;
}

async function eslintRules(file: string): Promise<string[]> {
  const eslint = new ESLint({ ignore: false });
  const results = await eslint.lintFiles([join(probeDirectory, file)]);
  return results
    .flatMap((result) => result.messages)
    .map((message) => message.ruleId ?? "")
    .toSorted();
}

describe("lint tool ownership", () => {
  const oxlint = oxlintRules();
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

  it("ESLint owns Svelte template rules", async () => {
    await expect(eslintRules("probe.svelte")).resolves.toStrictEqual([
      "local/no-raw-internal-href",
    ]);
  });

  it("oxfmt formats .svelte files", () => {
    const { stdout } = oxc("oxfmt", ["--stdin-filepath", "src/lib/components/probe.svelte"], {
      encoding: "utf8",
      input: "<script lang=\"ts\">\n  import x from './x.js';\n</script>\n",
    });

    expect(stdout).toContain('import x from "./x.js";');
  });

  it("ESLint leaves script rules to oxlint", async () => {
    await expect(eslintRules("probe.svelte.ts")).resolves.toStrictEqual([]);
  });
});

interface OxlintLayer {
  files: string[];
  rules: Record<string, unknown>;
}

interface OxlintConfig {
  categories: Record<string, string>;
  overrides: OxlintLayer[];
  rules: Record<string, unknown>;
}

/** The rules a config layer turns off, or the ones it turns on, with their plugin prefix. */
function rulesIn(rules: Record<string, unknown>, off: boolean): string[] {
  return Object.keys(rules)
    .filter((rule) => (rules[rule] === "off") === off)
    .map((rule) => (rule.includes("/") ? rule : `eslint/${rule}`));
}

/**
 * The `off` entries that change nothing: neither an enabled category nor a layer that shares one of
 * `paths` turns the rule on.
 */
function redundantExemptions(
  layers: OxlintLayer[],
  paths: string[],
  isInEnabledCategory: (rule: string) => boolean,
): string[] {
  const scopes = layers.map(({ files, rules }) => ({
    off: rulesIn(rules, true),
    on: new Set(rulesIn(rules, false)),
    paths: new Set(paths.filter((path) => files.some((glob) => posix.matchesGlob(path, glob)))),
  }));
  return scopes.flatMap((scope) =>
    scope.off.filter(
      (rule) =>
        !isInEnabledCategory(rule) &&
        !scopes.some(({ on, paths: other }) => on.has(rule) && !scope.paths.isDisjointFrom(other)),
    ),
  );
}

describe("oxlint rule policy", () => {
  it("turns a rule off only where something enables it", () => {
    const { stdout } = oxc("oxlint", ["--rules", "--format", "json"], { encoding: "utf8" });
    const categories = new Map(
      (JSON.parse(stdout) as { category: string; scope: string; value: string }[]).map(
        ({ category, scope, value }) => [`${scope}/${value}`, category],
      ),
    );
    const file = ".oxlintrc.json";
    const { config } = ts.parseConfigFileTextToJson(file, readFileSync(file, "utf8")) as {
      config: OxlintConfig;
    };
    const isInEnabledCategory = (rule: string) =>
      (config.categories[categories.get(rule) ?? ""] ?? "off") !== "off";
    const { stdout: tracked } = spawnSync("git", ["ls-files"], { encoding: "utf8" });
    const layers = [{ files: ["**"], rules: config.rules }, ...config.overrides];

    expect(isInEnabledCategory("eslint/no-debugger")).toBe(true);
    expect(isInEnabledCategory("eslint/no-ternary")).toBe(false);
    expect(redundantExemptions(layers, tracked.split("\n"), isInEnabledCategory)).toStrictEqual([]);
  });

  it("checks an exemption against the layers that share its files", () => {
    const layers = [
      { files: ["relay/**"], rules: { "no-ternary": "error" } },
      { files: ["relay/worker.ts"], rules: { "no-ternary": "off" } },
      { files: ["pipeline/**"], rules: { "no-debugger": "off", "no-ternary": "off" } },
    ];
    const paths = ["pipeline/main.ts", "relay/worker.ts"];

    expect(
      redundantExemptions(layers, paths, (rule) => rule === "eslint/no-debugger"),
    ).toStrictEqual(["eslint/no-ternary"]);
  });
});

describe("engine import boundary", () => {
  it("rejects store & component type imports through aliases and repeated parent segments", async () => {
    // Use real engine paths so the production override, not a copied rule, selects the probes.
    const probeStem = `lint-probe-${randomUUID()}`;
    const nestedDirectory = posix.join("src/lib/engine", probeStem);
    const rootProbe = posix.join("src/lib/engine", `${probeStem}.ts`);
    // `/` separators, matching how oxlint reports the paths it was given.
    const nestedProbe = posix.join(nestedDirectory, "probe.ts");
    await mkdir(nestedDirectory);
    try {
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

      // Run the filename scan before cleanup, forcing the overlap from concurrent test runs.
      expect(sourceFilenameOffenders("src/lib/engine")).toStrictEqual([]);

      const result = oxc(
        "oxlint",
        ["--config", ".oxlintrc.json", "--format", "json", rootProbe, nestedProbe],
        { encoding: "utf8" },
      );

      expect(result.error).toBeUndefined();

      const report = JSON.parse(result.stdout) as OxlintReport;
      const restricted = report.diagnostics.filter(
        ({ code }) => code === "eslint(no-restricted-imports)",
      );

      expect(restricted.filter(({ filename }) => filename === rootProbe)).toHaveLength(6);
      expect(restricted.filter(({ filename }) => filename === nestedProbe)).toHaveLength(3);
      expect(result.status).toBe(1);
    } finally {
      await rm(rootProbe, { force: true });
      await rm(nestedDirectory, { force: true, recursive: true });
    }
  });
});

describe("sync import boundary", () => {
  it("rejects direct stores in sync code & tests while accepting progress facades", async () => {
    const probeStem = `lint-probe-${randomUUID()}`;
    const directory = posix.join("src/lib/sync", probeStem);
    const blocked = posix.join(directory, "blocked.ts");
    const allowed = posix.join(directory, "allowed.ts");
    const blockedTest = posix.join(directory, "blocked.test.ts");
    await mkdir(directory);
    try {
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
      const result = oxc(
        "oxlint",
        ["--config", ".oxlintrc.json", "--format", "json", allowed, blocked, blockedTest],
        { encoding: "utf8" },
      );

      expect(result.error).toBeUndefined();

      const restricted = (JSON.parse(result.stdout) as OxlintReport).diagnostics.filter(
        ({ code }) => code === "eslint(no-restricted-imports)",
      );

      expect(restricted.filter(({ filename }) => filename === blocked)).toHaveLength(2);
      expect(restricted.filter(({ filename }) => filename === blockedTest)).toHaveLength(2);
      expect(restricted.filter(({ filename }) => filename === allowed)).toStrictEqual([]);
      expect(result.status).toBe(1);
    } finally {
      await rm(directory, { force: true, recursive: true });
    }
  });
});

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
          `export type Probe = ${layers.map((_, index) => `T${index}`).join(" | ")} | Relative | Sibling | Data;`,
        ].join("\n"),
      );
      const result = oxc("oxlint", ["--config", ".oxlintrc.json", "--format", "json", probe], {
        encoding: "utf8",
      });

      expect(result.error).toBeUndefined();

      const report = JSON.parse(result.stdout) as OxlintReport;
      const restricted = report.diagnostics.filter(
        ({ code }) => code === "eslint(no-restricted-imports)",
      );

      expect(restricted).toHaveLength(layers.length + 1);
      expect(result.status).toBe(1);
    } finally {
      await rm(probe, { force: true });
    }
  });
});
