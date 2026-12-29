import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/* oxlint-disable no-template-curly-in-string -- these tests assert literal GitHub Actions `${{ }}` expression text */
import playwrightPackage from "@playwright/test/package.json";
import { describe, expect, it, vi } from "vitest";
import { parse } from "yaml";

import { requireFixture } from "#lib/test-utils/require-fixture.js";

import type accessibilityConfig from "../playwright.config.js";
import { TIMING_ARTIFACT, TIMING_RETENTION_DAYS } from "../scripts/nightly-report/samples.js";
import type { StepDefinition } from "../scripts/verify.js";
import { STEPS } from "../scripts/verify.js";
import { runNode } from "./run-node.js";

/**
 * These tests hold what a broken workflow wouldn't otherwise reveal: a check that silently stops
 * running or stops failing, or a version that has drifted. Security checks live in
 * workflow-hardening.test.ts.
 */

interface Workflow {
  concurrency?: { "cancel-in-progress"?: boolean; group?: string };
  jobs?: Record<string, WorkflowJob>;
  on?: {
    pull_request?: unknown;
    push?: { branches?: string[] };
    schedule?: { cron: string }[];
  };
}

interface WorkflowJob {
  concurrency?: Workflow["concurrency"];
  container?: { image?: string; options?: string } | string;
  if?: string;
  needs?: string | string[];
  outputs?: Record<string, string>;
  steps?: WorkflowStep[];
  strategy?: { matrix?: Record<string, string[]> };
}

interface WorkflowStep {
  "continue-on-error"?: boolean;
  env?: Record<string, string>;
  id?: string;
  if?: string;
  name?: string;
  run?: string;
  uses?: string;
  with?: Record<string, boolean | number | string>;
}

const workflow = parse(readFileSync(".github/workflows/ci.yml", "utf8")) as Workflow;
const jobs = workflow.jobs ?? {};
const browserJobs = ["accessibility", "pwa"] as const;
const playwrightCli = join(import.meta.dirname, "../node_modules/@playwright/test/cli.js");
// Scheduled housekeeping: it reports on the repository rather than deciding whether code can merge.
const unrequiredJobs = ["nightly-report"];
const HOUR_SECONDS = 60 * 60;
const expectPinnedChromiumInBothConfigs = async (accessibility: typeof accessibilityConfig) => {
  const pwa = await import("../playwright.pwa.config.js");
  for (const config of [accessibility, pwa.default]) {
    expect(config.use).toMatchObject({ defaultBrowserType: "chromium" });
    expect(config.use).not.toHaveProperty("channel");
  }
};

describe("browser selection", () => {
  it.each(["true", "false", undefined])("selects pinned Chromium when CI is %s", async (ci) => {
    vi.stubEnv("CI", ci);
    // Workers skip the preview-owner probe; loading a config must not contact a server here.
    vi.stubEnv("TEST_WORKER_INDEX", "0");
    vi.resetModules();
    try {
      const accessibility = await import("../playwright.config.js");
      await expectPinnedChromiumInBothConfigs(accessibility.default);

      expect(accessibility.default.fullyParallel).toBe(true);
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });
});

const runCommands = (job: undefined | WorkflowJob): string[] =>
  job?.steps?.flatMap((step) => (step.run === undefined ? [] : [step.run])) ?? [];

interface PlaywrightSuite {
  specs?: { id: string; tests: { projectName: string }[] }[];
  suites?: PlaywrightSuite[];
}

const listedTestIds = (suite: PlaywrightSuite): string[] => [
  ...(suite.specs ?? []).flatMap(({ id, tests }) =>
    tests.map(({ projectName }) => JSON.stringify([projectName, id])),
  ),
  ...(suite.suites ?? []).flatMap((child) => listedTestIds(child)),
];

const listAccessibilityTests = async (args: string[] = []): Promise<string[]> => {
  const stdout = await runNode([playwrightCli, "test", "--list", "--reporter=json", ...args], {
    env: { ...process.env, CI: "true" },
  });
  return listedTestIds(JSON.parse(stdout) as PlaywrightSuite);
};

/** The `run` text of a job step that starts a verify step with no extra arguments. */
const verifyCommand = (name: string): string => `pnpm run verify -- --step=${name}`;

/** The verify step names a job runs: `pnpm run verify -- --step=<name>` or the `node` form. */
const verifySteps = (job: undefined | WorkflowJob): string[] =>
  runCommands(job).flatMap((command) =>
    [
      ...command.matchAll(
        /(?:pnpm run verify --|node scripts\/verify\.ts) --step=(?<step>[\w:-]+)/gu,
      ),
    ].map((match) => match[1]),
  );

/** Runs the workflow's real change detector over `files`, returning its outputs. */
const detectChanges = (event: string, ...files: string[]): Record<string, string> =>
  runDetector(event, files, HOUR_SECONDS);

/** Runs the change detector for a nightly run whose commit is `ageSeconds` old. */
const detectNight = (ageSeconds: number): Record<string, string> =>
  runDetector("schedule", [], ageSeconds);

const runDetector = (
  event: string,
  files: string[],
  ageSeconds: number,
): Record<string, string> => {
  const directory = mkdtempSync(join(tmpdir(), "ci-filter-"));
  const output = join(directory, "output");
  const now = Math.floor(Date.now() / 1000);
  try {
    const filter = jobs.changes.steps?.find((step) => step.id === "filter")?.run ?? "";
    const result = spawnSync(
      "bash",
      [
        "-eu",
        "-o",
        "pipefail",
        "-c",
        `
        gh() {
          if [[ $2 == */commits/* ]]; then printf '%s\\n' "$COMMITTED"; else printf '%s\\n' "$CHANGED_FILES"; fi
        }
        git() { if [[ $1 == diff ]]; then printf '%s\\n' "$CHANGED_FILES"; fi; }
        ${filter}
      `,
      ],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          BASE_SHA: "base",
          CHANGED_FILES: files.join("\n"),
          COMMITTED: Number.isNaN(ageSeconds) ? "" : String(now - ageSeconds),
          EVENT_NAME: event,
          GITHUB_OUTPUT: output,
          GITHUB_SHA: "head",
          PR_NUMBER: "689",
          REPOSITORY: "owner/repo",
        },
      },
    );

    expect([result.status, result.stderr]).toStrictEqual([0, expect.any(String)]);

    return Object.fromEntries(
      readFileSync(output, "utf8")
        .trim()
        .split("\n")
        .map((line) => {
          const separator = line.indexOf("=");
          return [line.slice(0, separator), line.slice(separator + 1)];
        }),
    );
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
};

describe("workflow triggers", () => {
  // Losing one of these stops its checks without failing anything: the schedule runs the nightly
  // jobs, & pushes to main run the full suite & produce the nightly report's samples.
  it("runs for pull requests, main pushes, & the nightly schedule", () => {
    expect(workflow.on).toHaveProperty("pull_request");
    expect(workflow.on?.push?.branches).toContain("main");
    expect(workflow.on?.schedule).not.toHaveLength(0);
  });

  // Main pushes & the schedule both run on refs/heads/main, so sharing a group would let a merge
  // cancel the nightly jobs, or the schedule cancel a push's timing sample, with nothing going red.
  it("keeps scheduled runs & main pushes from cancelling each other", () => {
    expect(workflow.concurrency?.["cancel-in-progress"]).toBe(true);
    expect(workflow.concurrency?.group).toContain("github.event_name");
  });
});

const expectPinnedSetup = (job: WorkflowJob): void => {
  const steps = job.steps ?? [];
  const pnpmIndex = steps.findIndex((entry) => entry.uses?.startsWith("pnpm/setup@") === true);
  if (pnpmIndex === -1) {
    return;
  }

  expect(steps[pnpmIndex].with?.version).toBeUndefined();
  expect(steps[pnpmIndex].with?.runtime).toBeUndefined();

  const nodeIndex = steps.findIndex(
    (entry) => entry.uses?.startsWith("actions/setup-node@") === true,
  );

  expect(nodeIndex).toBeGreaterThan(-1);
  expect(steps[nodeIndex].with?.["node-version-file"]).toBe(".node-version");
};
const pnpmRunScripts = ({ command }: StepDefinition) =>
  command.kind === "pnpm" && command.args[0] === "run" ? [command.args[1] ?? ""] : [];

describe("workflow jobs: verification", () => {
  // Lint runs on a separate runner from `check`, which is the only script that generates
  // .svelte-kit/tsconfig.json (required by oxlint's type-aware rules).
  it("generates SvelteKit's config before linting", () => {
    const lintCommands = runCommands(jobs.lint);

    expect(lintCommands.indexOf("pnpm exec svelte-kit sync")).toBeGreaterThan(-1);
    expect(lintCommands.indexOf("pnpm exec svelte-kit sync")).toBeLessThan(
      lintCommands.findIndex((command) => command.includes("--step=lint")),
    );
  });

  // `scripts/verify.ts` is the one list of steps: each step that names a job runs in exactly that job,
  // & every step a job runs is in the list. The commands themselves live in verify.ts.
  it("runs each verify step with a job exactly once, in that job", () => {
    const allSteps = Object.entries(jobs).flatMap(([jobName, job]) =>
      verifySteps(job).map((step) => [jobName, step] as const),
    );
    for (const step of STEPS.filter(({ job }) => job !== undefined)) {
      expect([step.name, allSteps.filter(([, name]) => name === step.name)]).toStrictEqual([
        step.name,
        [[step.job, step.name]],
      ]);
    }
    for (const [jobName, name] of allSteps) {
      const definition = STEPS.find((step) => step.name === name);

      expect(definition, `${jobName} runs unknown step ${name}`).toBeDefined();
      expect(definition?.job, `${name} is not meant for ${jobName}`).toBe(jobName);
    }
  });

  it("runs verification only through verify, not by calling scripts directly", () => {
    // Every line of every `run:` block, so a direct call after the first line is caught too. The
    // scripts are the ones a step runs (`pnpm run <script>` or `pnpm <script>`), plus the audit & the
    // tools a script wraps.
    const scripts = STEPS.flatMap((entry) => pnpmRunScripts(entry));
    const direct = new RegExp(
      // Script names are plain words, colons, & hyphens, so they need no regex escaping.
      `^(?:pnpm (?:run )?(?:${scripts.join("|")}|audit)(?:\\s|$)${String.raw`|pnpm exec (?:vitest|playwright|svelte-check)\b`}|node scripts/vitest-timings)`,
      "u",
    );
    const offenders = Object.entries(jobs).flatMap(([jobName, job]) =>
      runCommands(job)
        .flatMap((command) => command.split("\n").map((line) => line.trim()))
        .filter((line) => direct.test(line))
        .map((line) => `${jobName}: ${line}`),
    );

    expect(offenders).toStrictEqual([]);
    // The guard catches what it claims to: a direct call on a later line of a block.
    expect(direct.test("pnpm test")).toBe(true);
    expect(direct.test("pnpm run check:i18n")).toBe(true);
    expect(direct.test("pnpm exec vitest run")).toBe(true);
    expect(direct.test("pnpm run verify -- --step=lint")).toBe(false);
  });
});

describe("workflow jobs: test selection", () => {
  // Skipping a suite can hide a failure, so each case below proves a skip safe or runs the suite.
  it.each([
    [["relay/worker.ts"], true, false],
    [["relay/wrangler.toml"], true, false],
    [["src/lib/sync/follow.ts"], true, false],
    [["src/lib/sync/follow/relay-client.ts"], true, false],
    [["src/lib/utils/has-text.ts"], true, true],
    [["scripts/verify.ts"], false, true],
    [["scripts/sprites/sprite-manifest.ts"], false, true],
    [["pipeline/src/main.ts"], false, true],
    [[".github/workflows/deploy.yml"], false, true],
    [[".husky/pre-commit"], false, true],
    [[".claude/settings.json"], false, true],
    [[".codex/hooks.json"], false, true],
    [["stylelint.config.js"], false, true],
    [["playwright.pwa.config.ts"], false, true],
    [["scripts/vitest-wrangler-env.ts"], true, true],
    [["scripts/vitest-client-sequencer.ts"], false, true],
    [["src/app.css"], false, false],
    [["docs/styling.md"], false, false],
    [["tests/accessibility/home.spec.ts"], false, false],
    [["src/routes/+page.svelte", "scripts/verify.ts"], false, true],
    [["src/routes/+page.svelte", "relay/worker.ts"], true, false],
    [[], false, false],
  ] as const)(
    "selects the relay & scripts tests for a pull request changing %j",
    (files, relay, scripts) => {
      const outputs = detectChanges("pull_request", ...files);

      expect(outputs.relay).toBe(String(relay));
      expect(outputs.scripts).toBe(String(scripts));
    },
  );

  it.each([
    "package.json",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    ".node-version",
    "vite.config.ts",
    "tsconfig.json",
    ".github/workflows/ci.yml",
  ])("runs the relay & scripts tests when a pull request changes shared input %s", (file) => {
    expect(detectChanges("pull_request", file)).toMatchObject({ relay: "true", scripts: "true" });
  });

  it.each(["push", "schedule", "workflow_dispatch"])(
    "always runs the relay & scripts tests on %s",
    (event) => {
      expect(detectChanges(event, "src/app.css")).toMatchObject({ relay: "true", scripts: "true" });
    },
  );

  it("gives the test step every test file a pull request changes, & nothing else", () => {
    expect(
      detectChanges("pull_request", "src/a.test.ts", "src/a.ts", "scripts/b.test.ts", "c.spec.ts")
        .tests,
    ).toBe("src/a.test.ts scripts/b.test.ts");
    expect(detectChanges("pull_request", "src/a.ts").tests).toBe("");
  });

  it.each(["push", "schedule", "workflow_dispatch"])(
    "never holds %s runs to the changed-file timing limit",
    (event) => {
      expect(detectChanges(event, "src/a.test.ts").tests).toBe("");
    },
  );
});

describe("workflow jobs: test results & tooling", () => {
  // Without this wiring the changed-file timing limit & the test exclusions would silently stop
  // applying, and nothing else would fail.
  it("passes the change detector's results to the test step", () => {
    const testStep = jobs.test.steps?.find((step) => step.run === verifyCommand("test:budgets"));

    expect(jobs.test.needs).toBe("changes");
    expect(jobs.changes.outputs?.tests).toBe("${{ steps.filter.outputs.tests }}");
    expect(testStep?.env?.VITEST_TOUCHED_TEST_FILES).toBe("${{ needs.changes.outputs.tests }}");

    for (const gate of ["relay", "scripts"]) {
      expect(jobs.changes.outputs?.[gate]).toBe(`\${{ steps.filter.outputs.${gate} }}`);
      expect(testStep?.env?.[`VITEST_${gate.toUpperCase()}_CHANGED`]).toBe(
        `\${{ needs.changes.outputs.${gate} }}`,
      );
    }
  });

  it("lets a test failure fail the test job", () => {
    const testStep = jobs.test.steps?.find((step) => step.run === verifyCommand("test:budgets"));

    expect(testStep).toBeDefined();
    expect(testStep?.["continue-on-error"]).toBeUndefined();
  });

  // A renamed artifact would leave the nightly report with nothing to read, and a shorter retention
  // would make it fail on artifacts that have expired.
  it("uploads the timing artifact with the name & retention the nightly report expects", () => {
    const upload = jobs.test.steps?.find((step) => step.with?.name === TIMING_ARTIFACT);

    expect(upload?.uses).toMatch(/^actions\/upload-artifact@/u);
    expect(upload?.with?.["retention-days"]).toBe(TIMING_RETENTION_DAYS);
  });

  it("avoids commands that edit the checkout or require game assets", () => {
    const allCommands = Object.values(jobs)
      .flatMap((job) => runCommands(job))
      .join("\n");

    expect(allCommands).not.toMatch(/lint:fix|pipeline --|test:pipeline:assets/u);
  });

  it("takes the pnpm and Node versions from the repository, not the workflow", () => {
    const packageJson = JSON.parse(readFileSync("package.json", "utf8")) as {
      packageManager?: string;
    };

    expect(packageJson.packageManager).toMatch(/^pnpm@\d+\.\d+\.\d+$/u);
    expect(readFileSync(".node-version", "utf8").trim()).toMatch(/^\d+\.\d+\.\d+$/u);

    for (const job of Object.values(jobs)) {
      expectPinnedSetup(job);
    }
  });

  it("has pnpm download and run the .node-version release for every script", () => {
    const packageJson = JSON.parse(readFileSync("package.json", "utf8")) as {
      devEngines?: { runtime?: { name?: string; onFail?: string; version?: string } };
    };

    expect(packageJson.devEngines?.runtime).toStrictEqual({
      name: "node",
      onFail: "download",
      version: readFileSync(".node-version", "utf8").trim(),
    });
  });
});

describe("workflow on quiet nights", () => {
  it("runs everything until main's latest commit is over two days old", () => {
    expect(detectNight(47 * HOUR_SECONDS)).toMatchObject({ browser: "true", quiet: "false" });
    expect(detectNight(49 * HOUR_SECONDS)).toMatchObject({ browser: "false", quiet: "true" });
  });

  it("fails instead of skipping when GitHub returns no commit date", () => {
    expect(() => detectNight(Number.NaN)).toThrow("No commit date");
  });

  it.each(["pull_request", "push", "workflow_dispatch"])("never skips %s runs", (event) => {
    expect(runDetector(event, ["package.json"], 1000 * HOUR_SECONDS).quiet).toBe("false");
  });

  // Advisories appear without a push, so the report is the one job a quiet night still needs.
  it("skips every suite but still runs the nightly report", () => {
    expect(jobs.changes.outputs?.quiet).toBe("${{ steps.filter.outputs.quiet }}");

    for (const jobName of ["lint", "check", "test", "saves", "build"]) {
      expect([jobName, jobs[jobName].needs]).toStrictEqual([jobName, "changes"]);
      expect([jobName, jobs[jobName].if]).toStrictEqual([
        jobName,
        expect.stringContaining("needs.changes.outputs.quiet != 'true'"),
      ]);
    }

    // Forks & Dependabot can't read the saves' secrets, so that rule stays grouped on its own.
    expect(jobs.saves.if).toBe(
      "needs.changes.outputs.quiet != 'true' && (github.event_name != 'pull_request' || (github.event.pull_request.head.repo.full_name == github.repository && github.actor != 'dependabot[bot]'))",
    );

    const report = jobs["nightly-report"];

    expect(report.needs).toStrictEqual(["changes", "accessibility"]);
    expect(report.if).toBe("${{ !cancelled() && github.event_name == 'schedule' }}");

    const step = report.steps?.find(({ run }) => run === "node scripts/nightly-report.ts");

    expect(step?.env?.QUIET_NIGHT).toBe("${{ needs.changes.outputs.quiet }}");
  });
});

const stepsForJob = (name: string) => jobs[name].steps ?? [];

const accessibilityShards = () => jobs.accessibility.strategy?.matrix?.shard ?? [];

describe("workflow browser suites", () => {
  it("preserves hidden static assets in the build artifact served by browser suites", () => {
    const upload = jobs.build.steps?.find((step) => step.with?.name === "build-output");

    expect(upload?.uses).toMatch(/^actions\/upload-artifact@/u);
    expect(upload?.with?.path).toBe(".cloudflare/output/\n.svelte-kit/output/\n");
    expect(upload?.with?.["include-hidden-files"]).toBe(true);
  });

  it.each([
    "src/routes/+page.svelte",
    "static/icon.png",
    "tests/accessibility/routes.spec.ts",
    "src/lib/i18n/catalogs/shared.json",
    "scripts/lib/wuchale-storage.js",
    "wuchale.config.ts",
    "_headers",
    "scripts/playwright-preview.ts",
    "scripts/playwright-preview-owner.ts",
    "scripts/playwright-satoshi.ts",
    "scripts/playwright-new-helper.ts",
    "playwright.config.ts",
    "cloudflare.config.ts",
    "svelte.config.js",
    "vite.config.ts",
    "package.json",
    "pnpm-lock.yaml",
    ".node-version",
    ".github/workflows/ci.yml",
  ])("runs on a pull request that changes %s", (file) => {
    expect(detectChanges("pull_request", file).browser).toBe("true");
  });

  it.each([
    "docs/styling.md",
    "AGENTS.md",
    "scripts/verify.ts",
    "pipeline/src/main.ts",
    "scripts/playwright-preview.test.ts",
  ])("skips a pull request that only changes %s", (file) => {
    expect(detectChanges("pull_request", file).browser).toBe("false");
  });

  it.each(["push", "schedule", "workflow_dispatch"])("always runs for %s", (event) => {
    expect(detectChanges(event, "docs/styling.md").browser).toBe("true");
  });

  it("passes the change detector's result to the browser jobs", () => {
    expect(jobs.changes.outputs?.browser).toBe("${{ steps.filter.outputs.browser }}");

    for (const jobName of browserJobs) {
      expect(jobs[jobName].needs).toContain("changes");
      expect(jobs[jobName].if).toBe("needs.changes.outputs.browser == 'true'");
    }
  });

  // Each shard splits across the total its own entry names & runs only its share, so a missing
  // entry would silently skip that share of the tests.
  it("runs every accessibility shard", () => {
    const shards = accessibilityShards();
    const total = Number(shards[0]?.split("/")[1]);

    expect(total).toBeGreaterThan(0);
    expect(shards.toSorted()).toStrictEqual(
      Array.from({ length: total }, (_value, index) => `${String(index + 1)}/${String(total)}`),
    );
  });

  it("runs every unsharded accessibility test exactly once across the CI shards", async () => {
    const step = jobs.accessibility.steps?.find(({ id }) => id === "accessibility-tests");

    expect(step?.run).toBe(
      "pnpm run verify -- --step=test:accessibility --shard=${{ matrix.shard }}",
    );

    const shards = accessibilityShards();
    const [unsharded, ...listed] = await Promise.all([
      listAccessibilityTests(),
      ...shards.map((shard) => listAccessibilityTests([`--shard=${shard}`])),
    ]);
    const selected = listed.flat();

    expect(unsharded.length).toBeGreaterThan(0);
    expect(selected.toSorted()).toStrictEqual(unsharded.toSorted());
    expect(new Set(selected).size).toBe(unsharded.length);
  }, 90_000);

  it("runs browser suites in the matching pinned image without browser or apt installation", () => {
    for (const jobName of browserJobs) {
      expect(jobs[jobName].container).toStrictEqual({
        image: `mcr.microsoft.com/playwright:v${playwrightPackage.version}-noble`,
        options: "--ipc=host",
      });
      expect(runCommands(jobs[jobName]).join("\n")).not.toMatch(
        /playwright install|install-deps|--with-deps|apt-get/u,
      );
    }
  });

  // These steps continue past a failure to publish its evidence, so a job would pass without this.
  it.each([
    ["accessibility", "accessibility-tests"],
    ["pwa", "pwa-tests"],
  ])("still fails %s when its tests fail", (jobName, stepId) => {
    const steps = stepsForJob(jobName);

    expect(steps.find((step) => step.id === stepId)?.["continue-on-error"]).toBe(true);
    expect(steps.at(-1)?.if).toBe(`steps.${stepId}.outcome == 'failure'`);
    expect(steps.at(-1)?.run).toBe("exit 1");
  });
});

describe("workflow audit", () => {
  it.each(["pull_request", "push"])("detects dependency changes on %s", (event) => {
    for (const file of [
      "package.json",
      "pnpm-lock.yaml",
      "pnpm-workspace.yaml",
      ".github/workflows/ci.yml",
    ]) {
      expect([file, detectChanges(event, file).dependencies]).toStrictEqual([file, "true"]);
    }

    expect(detectChanges(event, "src/app.css", "docs/development-workflow.md").dependencies).toBe(
      "false",
    );
    expect(detectChanges(event).dependencies).toBe("false");
  });

  it("leaves scheduled audits to the report & keeps manual audits available", () => {
    expect(detectChanges("schedule").dependencies).toBe("false");
    expect(jobs.changes.outputs?.dependencies).toBe("${{ steps.filter.outputs.dependencies }}");
    expect(jobs.audit.needs).toBe("changes");
    expect(jobs.audit.if).toBe(
      "needs.changes.outputs.dependencies == 'true' || github.event_name == 'workflow_dispatch'",
    );
  });

  it("never masks a blocking audit failure", () => {
    const step = jobs.audit.steps?.find(
      (entry) => entry.run === "node scripts/verify.ts --step=audit",
    );

    expect(step).toBeDefined();
    expect(step?.["continue-on-error"]).toBeUndefined();
  });

  it("sets up pnpm before the install-free nightly audit", () => {
    const steps = stepsForJob("nightly-report");
    const setup = steps.findIndex((step) => step.uses?.startsWith("pnpm/setup@") === true);

    expect(setup).toBeGreaterThan(-1);
    expect(steps[setup].with?.install).toBe(false);
    expect(setup).toBeLessThan(
      steps.findIndex((step) => step.run === "node scripts/nightly-report.ts"),
    );
    expect(runCommands(jobs["nightly-report"])).not.toContain("pnpm install --frozen-lockfile");
  });
});

const isRequiredJob = (jobName: string) =>
  !unrequiredJobs.includes(jobName) && jobName !== "ci-passed";

describe("workflow gate", () => {
  it("keeps failure context best-effort & preserves the final result check", () => {
    const steps = stepsForJob("ci-passed");
    const contextIndex = steps.findIndex(
      (step) => step.run === "node scripts/ci-failure-context.ts",
    );

    expect(contextIndex).toBeGreaterThan(-1);
    expect(contextIndex).toBeLessThan(steps.length - 1);

    const contextSteps = steps.slice(0, contextIndex + 1);

    expect(contextSteps.length).toBeGreaterThan(0);

    for (const step of contextSteps) {
      expect(step["continue-on-error"]).toBe(true);
      expect(step.if).toBe(
        "github.event_name == 'pull_request' && contains(needs.*.result, 'failure')",
      );
    }

    expect(steps[contextIndex].env?.GH_TOKEN).toBe("${{ github.token }}");
  });

  it("aggregates every merge-relevant job into one always-reported check", () => {
    expect(jobs["ci-passed"].if).toBe("always()");

    for (const jobName of unrequiredJobs) {
      expect(jobs[jobName].if).toContain("github.event_name == 'schedule'");
    }

    expect(jobs["ci-passed"].needs).toStrictEqual(
      Object.keys(jobs).filter((entry) => isRequiredJob(entry)),
    );

    const check = jobs["ci-passed"].steps?.at(-1);

    expect(check?.if).toBeUndefined();
    expect(check?.["continue-on-error"]).toBeUndefined();
    expect(check?.env?.RESULTS).toBe("${{ join(needs.*.result, ' ') }}");
  });

  it.each([
    ["success success skipped", 0],
    ["success failure skipped", 1],
    ["success cancelled skipped", 1],
  ])("executes the actual aggregate gate for %s", (results, status) => {
    const command = jobs["ci-passed"].steps?.at(-1)?.run;

    expect(command).toBeTypeOf("string");

    const gate = requireFixture(command, "Missing aggregate gate command");
    const result = spawnSync("bash", ["-e", "-c", gate], {
      encoding: "utf8",
      env: { ...process.env, RESULTS: results },
    });

    expect(result.error).toBeUndefined();
    expect([result.status, result.stderr]).toStrictEqual([status, expect.any(String)]);
  });
});

const workflowJobs = (file: Workflow) => file.jobs ?? {};

describe("guarded paths workflow", () => {
  const source = readFileSync(".github/workflows/guarded-paths.yml", "utf8");

  // `opened` & multiple `labeled` events can arrive together. Even cancel-in-progress: false
  // replaces an existing pending run, leaving a cancelled required check that blocks merges.
  it("lets every required-check run finish independently", () => {
    const file = parse(source) as Workflow;

    expect(file.concurrency).toBeUndefined();

    for (const job of Object.values(workflowJobs(file))) {
      expect(job.concurrency).toBeUndefined();
    }
  });
});
