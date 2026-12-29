import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { hasText } from "#lib/utils/has-text.ts";

import capturedAudit from "./fixtures/nightly-audit.json";
import type { CommandRunner } from "./lib/github-issue.js";
import { reportNightly, synchronizeNightlyIssue } from "./nightly-report.js";
import {
  summarizePlaywrightReport,
  synchronizeAccessibilityIssue,
} from "./nightly-report/accessibility.js";
import { auditFindings, retryFindings, timingFindings } from "./nightly-report/findings.js";
import { TIMING_RETENTION_DAYS, recentSamples } from "./nightly-report/samples.js";
import type { TimingSample } from "./nightly-report/samples.js";

// Captured with pnpm 11.28.2 on October 31, 2026, in a temporary copy of the workspace with
// auditConfig removed: pnpm audit --audit-level=low --json. Higher severities below are synthetic.
const clearAudit = JSON.stringify({ ...capturedAudit, advisories: {} });
const previousTimingFindings = [
  "The Vitest step's median wall time is 121.0 s, over its 120 s line.",
  "`slow.test.ts` has a median of 8.0 s, over its 5 s line.",
];
const previousReport = {
  body: [
    "<!-- mistria-nightly-report -->",
    "Repository health findings.",
    "",
    ...previousTimingFindings.map((finding) => `- ${finding}`),
    "- Dependency audit: `old-package` has a high advisory.",
    "- Timing report incomplete: only 1 readable samples; existing timing findings have not been rechecked.",
    "",
    "[Workflow run](https://example.test/old-run)",
    "",
    "Agent: claude-code",
  ].join("\n"),
  number: 42,
};
const advisoryAudit = (severity = "moderate"): string => {
  const report = structuredClone(capturedAudit);
  report.advisories["1243505"].severity = severity;
  return JSON.stringify(report);
};

describe(auditFindings, () => {
  it.each(["moderate", "high", "critical"])(
    "reports %s advisories with actionable links",
    async (severity) => {
      const run = vi.fn<() => Promise<string>>().mockResolvedValue(advisoryAudit(severity));
      const findings = await auditFindings(run);

      expect(run).toHaveBeenCalledExactlyOnceWith(
        "pnpm",
        ["audit", "--audit-level=moderate", "--json"],
        { acceptedExitCodes: [0, 1] },
      );
      expect(findings).toHaveLength(1);
      expect(findings[0]).toContain("`deepmerge`");
      expect(findings[0]).toContain(severity);
      expect(findings[0]).toContain("https://github.com/advisories/GHSA-gcqx-w48m-w2h4");
    },
  );

  it("ignores the captured low advisory & lower severities", async () => {
    await expect(
      auditFindings(() => Promise.resolve(JSON.stringify(capturedAudit))),
    ).resolves.toStrictEqual([]);
    await expect(
      auditFindings(() => Promise.resolve(advisoryAudit("info"))),
    ).resolves.toStrictEqual([]);
  });

  it("uses filtered advisories, since metadata still counts accepted exceptions", async () => {
    const report = JSON.parse(clearAudit) as typeof capturedAudit;
    report.metadata.vulnerabilities.high = 1;

    await expect(
      auditFindings(() => Promise.resolve(JSON.stringify(report))),
    ).resolves.toStrictEqual([]);
  });

  it.each([
    "not json",
    "null",
    "{}",
    '{"error":{"code":"ECONNRESET"}}',
    JSON.stringify({ ...capturedAudit, advisories: null }),
    JSON.stringify({ ...capturedAudit, metadata: {} }),
    JSON.stringify({ ...capturedAudit, error: { code: "ECONNRESET" } }),
    JSON.stringify({
      ...capturedAudit,
      metadata: { vulnerabilities: { ...capturedAudit.metadata.vulnerabilities, high: -1 } },
    }),
    JSON.stringify({ ...capturedAudit, advisories: { broken: {} } }),
    advisoryAudit("unknown"),
  ])("rejects unusable audit output: %s", async (output) => {
    await expect(auditFindings(() => Promise.resolve(output))).rejects.toThrow(
      /JSON|Dependency audit/u,
    );
  });
});

const sample = (elapsedMs: number, durations: Record<string, number> = {}) => ({
  elapsedMs,
  files: Object.entries(durations).map(([file, durationMs]) => ({
    durationMs,
    file,
    project: "node",
  })),
});

const relaySamples = (durationMs: number) =>
  Array.from({ length: 3 }, () => sample(80_000, { "relay/worker.test.ts": durationMs }));

const retriedSample: TimingSample = {
  elapsedMs: 100,
  files: [
    {
      durationMs: 100,
      file: "src/example.client.test.ts",
      project: "client",
      retries: [{ name: "suite > flaky", retryCount: 1, state: "passed" }],
    },
  ],
};

describe(retryFindings, () => {
  it("reports retries even in a single sample, while accepting older artifacts", () => {
    expect(retryFindings([sample(100), retriedSample, retriedSample])).toStrictEqual([
      "Vitest retry: [client] `src/example.client.test.ts` > suite > flaky retried 1 time(s), ended passed (2 recent runs).",
    ]);
    expect(retryFindings([sample(100)])).toStrictEqual([]);
  });

  it("also reports exhausted retries & distinguishes projects with the same test name", () => {
    const failed: TimingSample = {
      elapsedMs: 100,
      files: [
        {
          durationMs: 100,
          file: "src/example.client.test.ts",
          project: "client-isolated",
          retries: [{ name: "suite > flaky", retryCount: 1, state: "failed" }],
        },
      ],
    };

    expect(retryFindings([retriedSample, failed])).toStrictEqual([
      "Vitest retry: [client] `src/example.client.test.ts` > suite > flaky retried 1 time(s), ended passed (1 recent runs).",
      "Vitest retry: [client-isolated] `src/example.client.test.ts` > suite > flaky retried 1 time(s), ended failed (1 recent runs).",
    ]);
  });
});

describe(timingFindings, () => {
  it("reports nothing when the typical run is within its lines", () => {
    const samples = [
      sample(80_000, { "a.test.ts": 1000 }),
      sample(90_000, { "a.test.ts": 1200 }),
      sample(100_000, { "a.test.ts": 900 }),
    ];

    expect(timingFindings(samples)).toStrictEqual([]);
  });

  it("ignores one slow run, because it compares medians", () => {
    const samples = [
      sample(80_000, { "a.test.ts": 1000 }),
      sample(400_000, { "a.test.ts": 60_000 }),
      sample(90_000, { "a.test.ts": 1200 }),
    ];

    expect(timingFindings(samples)).toStrictEqual([]);
  });

  it("reports a suite whose median wall time passed its line", () => {
    const samples = [sample(121_000), sample(125_000), sample(90_000)];

    expect(timingFindings(samples)).toStrictEqual([
      "The Vitest step's median wall time is 121.0 s, over its 120 s line.",
    ]);
  });

  it("reports each file whose median passed its warning line, slowest first", () => {
    const samples = [
      sample(80_000, { "a.test.ts": 6000, "b.test.ts": 9000 }),
      sample(80_000, { "a.test.ts": 7000, "b.test.ts": 8000 }),
      sample(80_000, { "a.test.ts": 6500, "b.test.ts": 8500, "c.test.ts": 100 }),
    ];

    expect(timingFindings(samples)).toStrictEqual([
      "`b.test.ts` has a median of 8.5 s, over its 5 s line.",
      "`a.test.ts` has a median of 6.5 s, over its 5 s line.",
    ]);
  });

  it("holds the real Workers integration to its own line", () => {
    expect(timingFindings(relaySamples(22_000))).toStrictEqual([]);
    expect(timingFindings(relaySamples(31_000))).toHaveLength(1);
  });

  it("uses only the runs that include a file, since the cleanup test doesn't always run", () => {
    const samples = [
      sample(80_000),
      sample(80_000, { "a.test.ts": 6000 }),
      sample(80_000),
      sample(80_000, { "a.test.ts": 6000 }),
      sample(80_000, { "a.test.ts": 6000 }),
    ];

    expect(timingFindings(samples)).toHaveLength(1);
  });

  it("ignores a file with too few samples, so one slow run of a new file can't file an issue", () => {
    const samples = [
      sample(80_000, { "new.test.ts": 9000 }),
      sample(80_000, { "new.test.ts": 9000 }),
      sample(80_000),
      sample(80_000),
    ];

    expect(timingFindings(samples)).toStrictEqual([]);
  });
});

const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

interface RunOverrides {
  conclusion?: string;
  createdAt?: string;
}
const writeDownloadedTimingSample = (args: readonly string[], id: string) => {
  const directory = args.find((arg) => arg.startsWith("--dir="))?.slice("--dir=".length) ?? "";
  const timings = Number(id) === -1 ? retriedSample : sample(Number(id));
  writeFileSync(join(directory, "timings.json"), JSON.stringify(timings));
  return Promise.resolve("");
};

const artifactRunner = (
  runIds: number[],
  unreadable: number[] = [],
  { conclusion = "success", createdAt = daysAgo(1) }: RunOverrides = {},
) => {
  const downloaded: string[] = [];
  const listings: (readonly string[])[] = [];
  const run = (_command: string, args: readonly string[]) => {
    if (args[1] === "list") {
      listings.push(args);
      return Promise.resolve(
        JSON.stringify(runIds.map((databaseId) => ({ conclusion, createdAt, databaseId }))),
      );
    }
    const [id] = args.slice(2);
    downloaded.push(id);
    if (unreadable.includes(Number(id))) {
      return Promise.reject(new Error("no artifact"));
    }
    return writeDownloadedTimingSample(args, id);
  };
  return { downloaded, listings, run };
};

const recorder = (issues: { body: string; number: number }[]) => {
  const calls: { args: readonly string[]; input?: string }[] = [];
  const run: CommandRunner = (_command, args, { input } = {}) => {
    calls.push({ args, input });
    return Promise.resolve(args[1] === "list" ? JSON.stringify(issues) : "");
  };
  const writes = () => calls.filter(({ args }) => args[1] !== "list");
  return { run, writes };
};

interface NightlyScenario {
  audit?: Error | string;
  issues?: { body: string; number: number }[];
  overrides?: RunOverrides;
}

/** Answers listings for the issue search & for `runIds`, recording anything that writes. */
const nightlyRunner = (
  runIds: number[],
  unreadable: number[],
  { audit = clearAudit, issues = [], overrides = {} }: NightlyScenario = {},
) => {
  const artifacts = artifactRunner(runIds, unreadable, overrides);
  const writes: (readonly string[])[] = [];
  const bodies: string[] = [];
  const run: CommandRunner = (command, args, { input } = {}) => {
    if (command === "pnpm") {
      return audit instanceof Error ? Promise.reject(audit) : Promise.resolve(audit);
    }
    if (args[0] === "run") {
      return artifacts.run(command, args);
    }
    if (args[1] === "list") {
      return Promise.resolve(JSON.stringify(issues));
    }
    writes.push(args);
    if (hasText(input)) {
      bodies.push(input);
    }
    return Promise.resolve("");
  };
  return { bodies, run, writes };
};

describe(recentSamples, () => {
  it("reads the timing artifacts from pushes to main, which don't collect coverage", async () => {
    const { listings, run } = artifactRunner([1, 2]);

    await expect(recentSamples(run)).resolves.toStrictEqual({
      samples: [sample(1), sample(2)],
      unreadableRuns: 0,
    });
    expect(listings[0]).toStrictEqual(expect.arrayContaining(["--branch=main", "--event=push"]));
  });

  it("skips a run with no artifact, such as a cancelled one", async () => {
    const { run } = artifactRunner([1, 2, 3], [2]);
    vi.spyOn(console, "warn").mockReturnValue();
    const { samples } = await recentSamples(run);

    expect(samples.map(({ elapsedMs }) => elapsedMs)).toStrictEqual([1, 3]);

    vi.restoreAllMocks();
  });

  it("stops downloading once it has enough samples", async () => {
    const { downloaded, run } = artifactRunner(
      Array.from({ length: 20 }, (_value, index) => index),
    );
    const { samples } = await recentSamples(run);

    expect(samples).toHaveLength(10);
    expect(downloaded).toHaveLength(10);
  });

  it("ignores runs whose artifacts have expired", async () => {
    const { downloaded, run } = artifactRunner([1, 2], [1, 2], {
      createdAt: daysAgo(TIMING_RETENTION_DAYS + 1),
    });

    await expect(recentSamples(run)).resolves.toStrictEqual({ samples: [], unreadableRuns: 0 });
    expect(downloaded).toStrictEqual([]);
  });

  it("fails when no pushes are listed, since a quiet main still lists its old ones", async () => {
    const { run } = artifactRunner([]);

    await expect(recentSamples(run)).rejects.toThrow("No pushes to main");
  });
});

const failTimingList =
  (run: CommandRunner): CommandRunner =>
  (command, args, execution) =>
    args[0] === "run"
      ? Promise.reject(new Error("cannot list runs"))
      : run(command, args, execution);

describe("reportNightly: retry advisories & incomplete samples", () => {
  const workflowUrl = "https://example.test/run";

  it("publishes retries despite insufficient samples & retains earlier timing warnings", async () => {
    const { bodies, run, writes } = nightlyRunner([-1], [], {
      audit: clearAudit,
      issues: [previousReport],
    });
    vi.spyOn(console, "warn").mockReturnValue();
    await reportNightly({ run, workflowUrl });

    expect(writes.map((args) => args.slice(0, 3))).toStrictEqual([["issue", "edit", "42"]]);
    expect(bodies[0]).toContain("suite > flaky");
    expect(bodies[0].split("\n")).toStrictEqual(
      expect.arrayContaining(previousTimingFindings.map((finding) => `- ${finding}`)),
    );

    vi.restoreAllMocks();
  });

  it("includes retries in complete reports", async () => {
    const { bodies, run } = nightlyRunner([-1, 1, 2], []);
    await reportNightly({ run, workflowUrl });

    expect(bodies[0]).toContain("suite > flaky");
  });

  it("fails when it can't read any timing artifact, so the report can't go dark quietly", async () => {
    const { run, writes } = nightlyRunner([1, 2, 3], [1, 2, 3]);
    vi.spyOn(console, "warn").mockReturnValue();

    await expect(reportNightly({ run, workflowUrl })).rejects.toThrow("No timing samples");
    expect(writes).toStrictEqual([]);

    vi.restoreAllMocks();
  });

  it.each([
    { name: "every artifact has expired", overrides: { createdAt: daysAgo(15) } },
    { name: "the only recent runs were cancelled", overrides: { conclusion: "cancelled" } },
  ])("passes without touching the issue when $name", async ({ overrides }) => {
    const { run, writes } = nightlyRunner([1, 2], [1, 2], {
      audit: clearAudit,
      issues: [previousReport],
      overrides,
    });
    vi.spyOn(console, "warn").mockReturnValue();
    await reportNightly({ run, workflowUrl });

    expect(writes).toStrictEqual([]);

    vi.restoreAllMocks();
  });

  it("leaves everything alone with too few samples to trust a median", async () => {
    const { run, writes } = nightlyRunner([1, 2], [], {
      audit: clearAudit,
      issues: [{ body: "<!-- mistria-nightly-report -->\nold findings", number: 42 }],
    });
    vi.spyOn(console, "warn").mockReturnValue();
    await reportNightly({ run, workflowUrl });

    expect(writes).toStrictEqual([]);

    vi.restoreAllMocks();
  });
});

describe("reportNightly: issue lifecycle & complete findings", () => {
  const workflowUrl = "https://example.test/run";

  it("closes the existing issue only after timing & advisories both clear", async () => {
    const { run, writes } = nightlyRunner([1, 2, 3], [], {
      audit: clearAudit,
      issues: [previousReport],
    });
    await reportNightly({ run, workflowUrl });

    expect(writes.map((args) => args.slice(0, 3))).toStrictEqual([
      ["issue", "comment", "42"],
      ["issue", "close", "42"],
    ]);
  });

  it("reports the findings from enough samples", async () => {
    const { run, writes } = nightlyRunner([200_000, 200_001, 200_002], []);
    await reportNightly({ run, workflowUrl });

    expect(writes.map((args) => args.slice(0, 2))).toStrictEqual([["issue", "create"]]);
  });

  it("reports advisories together with timing findings", async () => {
    const { bodies, run, writes } = nightlyRunner([200_000, 200_001, 200_002], [], {
      audit: advisoryAudit(),
    });
    await reportNightly({ run, workflowUrl });

    expect(writes.map((args) => args.slice(0, 2))).toStrictEqual([["issue", "create"]]);
    expect(bodies[0]).toContain("`deepmerge`");
    expect(bodies[0]).toContain("median wall time");
    expect(bodies[0]).not.toContain("None of these fail a pull request");
  });

  it.each([{ ids: [1] }, { ids: [1, 2] }])(
    "reports advisories despite insufficient timing samples: $ids",
    async ({ ids }) => {
      const { bodies, run, writes } = nightlyRunner(ids, [], { audit: advisoryAudit() });
      vi.spyOn(console, "warn").mockReturnValue();
      await reportNightly({ run, workflowUrl });

      expect(writes.map((args) => args.slice(0, 2))).toStrictEqual([["issue", "create"]]);
      expect(bodies[0]).toContain("`deepmerge`");
      expect(bodies[0]).toContain("Timing");

      vi.restoreAllMocks();
    },
  );
});

const runTwoIncompleteNightlyUpdates = async (workflowUrl: string) => {
  const first = nightlyRunner([1], [], { audit: advisoryAudit(), issues: [previousReport] });
  await reportNightly({ run: first.run, workflowUrl });
  const second = nightlyRunner([1, 2], [], {
    audit: advisoryAudit(),
    issues: [{ body: first.bodies[0], number: 42 }],
  });
  await reportNightly({ run: second.run, workflowUrl });
  return { first, second };
};

const expectIncompleteAuditNote = (bodies: string[]) => {
  expect(bodies[0]).toContain("`deepmerge`");
  expect(bodies[0]).toContain("Timing report incomplete");
};

const expectRetainedTimingWarnings = (first: string, second: string): void => {
  for (const body of [first, second]) {
    const timingLines = body.split("\n").filter((line) => line.includes("median"));

    expect(timingLines).toStrictEqual(previousTimingFindings.map((finding) => `- ${finding}`));
    expect(body).toContain("`deepmerge`");
    expect(body).not.toContain("`old-package`");
    expect(body).not.toContain("https://example.test/old-run");
    expect(body.split("Timing report incomplete:")).toHaveLength(2);
  }
};

describe("reportNightly: updates after incomplete or failed reads", () => {
  const workflowUrl = "https://example.test/run";

  it("retains timing warnings across repeated incomplete updates & replaces old advisories", async () => {
    vi.spyOn(console, "warn").mockReturnValue();
    const { first, second } = await runTwoIncompleteNightlyUpdates(workflowUrl);

    expect(first.writes.map((args) => args.slice(0, 3))).toStrictEqual([["issue", "edit", "42"]]);
    expect(second.writes.map((args) => args.slice(0, 3))).toStrictEqual([["issue", "edit", "42"]]);

    expectRetainedTimingWarnings(first.bodies[0], second.bodies[0]);
    vi.restoreAllMocks();
  });

  it("updates the existing issue with advisories before failing on zero timing samples", async () => {
    const { bodies, run, writes } = nightlyRunner([1], [1], {
      audit: advisoryAudit(),
      issues: [previousReport],
    });
    vi.spyOn(console, "warn").mockReturnValue();

    await expect(reportNightly({ run, workflowUrl })).rejects.toThrow("No timing samples");

    vi.restoreAllMocks();

    expect(writes.map((args) => args.slice(0, 3))).toStrictEqual([["issue", "edit", "42"]]);

    expectIncompleteAuditNote(bodies);

    expect(bodies[0].split("\n")).toStrictEqual(
      expect.arrayContaining(previousTimingFindings.map((finding) => `- ${finding}`)),
    );
    expect(bodies[0]).not.toContain("`old-package`");
  });

  it.each(["not json", '{"error":{"code":"ECONNRESET"}}', new Error("pnpm exited with status 2")])(
    "fails without changing the issue when the audit couldn't run: %s",
    async (audit) => {
      const { run, writes } = nightlyRunner([1, 2, 3], [], { audit });

      await expect(reportNightly({ run, workflowUrl })).rejects.toThrow(
        /JSON|Dependency audit|pnpm exited/u,
      );
      expect(writes).toStrictEqual([]);
    },
  );

  it("publishes advisories even when listing timing runs fails", async () => {
    const runner = nightlyRunner([], [], { audit: advisoryAudit(), issues: [previousReport] });
    const run = failTimingList(runner.run);

    await expect(reportNightly({ run, workflowUrl })).rejects.toThrow("cannot list runs");
    expect(runner.bodies[0]).toContain("`deepmerge`");
    expect(runner.bodies[0].split("\n")).toStrictEqual(
      expect.arrayContaining(previousTimingFindings.map((finding) => `- ${finding}`)),
    );

    for (const fragment of ["`old-package`", "Timing report incomplete:"]) {
      expect(runner.bodies[0]).not.toContain(fragment);
    }

    expect(runner.writes.map((args) => args.slice(0, 3))).toStrictEqual([["issue", "edit", "42"]]);
  });
});

describe(synchronizeNightlyIssue, () => {
  const workflowUrl = "https://example.test/run";
  const marked = { body: "<!-- mistria-nightly-report -->\nold findings", number: 42 };
  const unrelated = { body: "Discuss the Nightly CI report idea.", number: 7 };

  it("stays quiet when there are no findings & no open issue", async () => {
    const { run, writes } = recorder([unrelated]);
    await synchronizeNightlyIssue({ findings: [], run, workflowUrl });

    expect(writes()).toStrictEqual([]);
  });

  it("files one issue with the findings, the run, & attribution", async () => {
    const { run, writes } = recorder([unrelated]);
    await synchronizeNightlyIssue({ findings: ["`a.test.ts` is slow."], run, workflowUrl });
    const [create] = writes();

    expect(writes()).toHaveLength(1);
    expect(create.args.slice(0, 2)).toStrictEqual(["issue", "create"]);

    for (const fragment of [
      "<!-- mistria-nightly-report -->",
      "`a.test.ts` is slow.",
      workflowUrl,
    ]) {
      expect(create.input).toContain(fragment);
    }

    expect(create.input?.trimEnd().endsWith("Agent: claude-code")).toBe(true);
  });

  it("updates the open issue in place, so a standing finding doesn't notify every night", async () => {
    const { run, writes } = recorder([marked]);
    await synchronizeNightlyIssue({ findings: ["`a.test.ts` is slower."], run, workflowUrl });
    const [edit] = writes();

    expect(writes()).toHaveLength(1);
    expect(edit.args).toStrictEqual(["issue", "edit", "42", "--body-file", "-"]);
    expect(edit.input).toContain("<!-- mistria-nightly-report -->");
    expect(edit.input).toContain("`a.test.ts` is slower.");
  });

  it("closes the open issue once the findings clear", async () => {
    const { run, writes } = recorder([marked]);
    await synchronizeNightlyIssue({ findings: [], run, workflowUrl });

    expect(writes().map(({ args }) => args.slice(0, 3))).toStrictEqual([
      ["issue", "comment", "42"],
      ["issue", "close", "42"],
    ]);
    expect(writes()[0].input?.trimEnd().endsWith("Agent: claude-code")).toBe(true);
  });
});

const accessibilityReport = (
  message = "Accessibility violations:\nroute: /\nrule: color-contrast",
) => ({ suites: [{ specs: [{ tests: [{ results: [{ errors: [{ message }] }] }] }] }] });

const MARKED_ACCESSIBILITY_ISSUE = JSON.stringify([
  { body: "<!-- mistria-accessibility-monitor -->\nregression", number: 42 },
]);
const UNRELATED_ACCESSIBILITY_ISSUE = JSON.stringify([
  { body: "Track the accessibility monitor rollout.", number: 687 },
]);

const rejectMutations = (_command: string, args: readonly string[]): Promise<string> =>
  args[1] === "list" ? Promise.resolve("[]") : Promise.reject(new Error("unexpected mutation"));

const accessibilityIssueList = (args: readonly string[], issueList: string): Promise<string> =>
  Promise.resolve(args[1] === "list" ? issueList : "");

describe("accessibility issue sync", () => {
  it("extracts bounded, actionable accessibility failures", () => {
    expect(summarizePlaywrightReport(accessibilityReport())).toStrictEqual([
      "Accessibility violations:\nroute: /\nrule: color-contrast",
    ]);
  });

  it("creates one attributed issue using argument arrays and stdin", async () => {
    const calls: { args: readonly string[]; input?: string }[] = [];
    const run: CommandRunner = (_command, args, { input } = {}) => {
      calls.push({ args, input });
      return accessibilityIssueList(args, "[]");
    };
    await synchronizeAccessibilityIssue({
      report: accessibilityReport(),
      result: "failure",
      run,
      workflowUrl: "https://example.test/run/1",
    });

    expect(calls[1]?.args).toContain("create");
    expect(calls[1]?.args).toStrictEqual(expect.arrayContaining(["--type", "Bug"]));
    expect(calls[1]?.input).toContain("route: /");
    expect(calls[1]?.input).toContain("Agent: codex");
  });

  it("comments on an existing issue instead of duplicating it", async () => {
    const calls: (readonly string[])[] = [];
    const run = (_command: string, args: readonly string[]): Promise<string> => {
      calls.push(args);
      return accessibilityIssueList(args, MARKED_ACCESSIBILITY_ISSUE);
    };
    await synchronizeAccessibilityIssue({
      report: accessibilityReport(),
      result: "failure",
      run,
      workflowUrl: "https://example.test/run/2",
    });

    expect(calls[1]?.slice(0, 3)).toStrictEqual(["issue", "comment", "42"]);
  });

  it("comments and closes an existing issue after recovery", async () => {
    const calls: (readonly string[])[] = [];
    const run = (_command: string, args: readonly string[]): Promise<string> => {
      calls.push(args);
      return accessibilityIssueList(args, MARKED_ACCESSIBILITY_ISSUE);
    };
    await synchronizeAccessibilityIssue({
      result: "success",
      run,
      workflowUrl: "https://example.test/run/3",
    });

    expect(calls.map((args) => args[1])).toStrictEqual(["list", "comment", "close"]);
  });

  it("ignores search matches without the exact marker after recovery", async () => {
    const calls: (readonly string[])[] = [];
    const run = (_command: string, args: readonly string[]): Promise<string> => {
      calls.push(args);
      return accessibilityIssueList(args, UNRELATED_ACCESSIBILITY_ISSUE);
    };
    await synchronizeAccessibilityIssue({
      result: "success",
      run,
      workflowUrl: "https://example.test/run/4",
    });

    expect(calls.map((args) => args[1])).toStrictEqual(["list"]);
  });

  it("creates a new issue when only unmarked issues match the search", async () => {
    const calls: (readonly string[])[] = [];
    const run = (_command: string, args: readonly string[]): Promise<string> => {
      calls.push(args);
      return accessibilityIssueList(args, UNRELATED_ACCESSIBILITY_ISSUE);
    };
    await synchronizeAccessibilityIssue({
      report: accessibilityReport(),
      result: "failure",
      run,
      workflowUrl: "https://example.test/run/5",
    });

    expect(calls.map((args) => args[1])).toStrictEqual(["list", "create"]);
    expect(calls[1]).not.toContain("687");
  });

  it("leaves GitHub alone when CI skipped the suites on a quiet night", async () => {
    const run = vi.fn<() => Promise<string>>();
    await synchronizeAccessibilityIssue({
      quiet: true,
      result: "skipped",
      run,
      workflowUrl: "run",
    });

    expect(run).not.toHaveBeenCalled();
  });

  it.each([
    { quiet: false, result: "skipped" },
    { quiet: true, result: "failure" },
  ])("still fails without a report when quiet is $quiet & the result is $result", async (night) => {
    await expect(
      synchronizeAccessibilityIssue({ ...night, run: rejectMutations, workflowUrl: "run" }),
    ).rejects.toThrow("setup failed");
  });

  it("rejects setup failures without mutating GitHub", async () => {
    await expect(
      synchronizeAccessibilityIssue({
        result: "failure",
        run: rejectMutations,
        workflowUrl: "run",
      }),
    ).rejects.toThrow("setup failed");
  });
});
