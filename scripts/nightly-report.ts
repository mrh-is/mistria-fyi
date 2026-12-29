import "#scripts/lib/require-pinned-node";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { glob, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { MS_PER_DAY, MS_PER_SECOND } from "#lib/utils/units.ts";
import { arrayOf, number, object, parseJson, string } from "#scripts/lib/check-json";
import { defaultCommandRunner, findMarkedIssue } from "#scripts/lib/github-issue";
import type { CommandRunner } from "#scripts/lib/github-issue";
import { fileLimits, fileTimings } from "#scripts/vitest-timings";
import type { FileTiming } from "#scripts/vitest-timings";

// An accessibility regression is a product bug, so it keeps its own issue instead of a line here.
const ACCESSIBILITY_MARKER = "<!-- mistria-accessibility-monitor -->";
const ACCESSIBILITY_TITLE = "Automated accessibility regression detected";

const MARKER = "<!-- mistria-nightly-report -->";
const TITLE = "Nightly CI report";
const ISSUE_TYPE = "Task";

// Pull requests don't fail on wall time, so this line is what catches the suite growing. Main's
// step took 73-119 s, with a median of about 90 s, when this was set (#13).
const WALL_LINE_MS = 120_000;
// One slow runner shouldn't file an issue, so findings compare medians over main's recent pushes,
// for the run as a whole & for each file.
const SAMPLE_RUNS = 10;
const MINIMUM_SAMPLES = 3;
const TIMING_ARTIFACT = "vitest-timings";
// Matches the artifact's retention-days in ci.yml. GitHub deletes artifacts after that, so an older
// run has nothing to read.
const TIMING_RETENTION_DAYS = 14;

interface TimingSample {
  elapsedMs: number;
  files: FileTiming[];
}

const timingSample = object<TimingSample>({ elapsedMs: number, files: fileTimings });

interface ListedRun {
  conclusion: string;
  createdAt: string;
  databaseId: number;
}

const listedRuns = arrayOf(
  object<ListedRun>({ conclusion: string, createdAt: string, databaseId: number }),
);

const SEVERITIES = ["info", "low", "moderate", "high", "critical"] as const;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

interface Advisory {
  github_advisory_id: string;
  module_name: string;
  severity: string;
  title: string;
  url: string;
}

const isAdvisory = (advisory: unknown): advisory is Advisory =>
  isRecord(advisory) &&
  typeof advisory.severity === "string" &&
  SEVERITIES.some((severity) => severity === advisory.severity) &&
  typeof advisory.module_name === "string" &&
  advisory.module_name !== "" &&
  typeof advisory.title === "string" &&
  advisory.title !== "" &&
  typeof advisory.github_advisory_id === "string" &&
  /^GHSA-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}$/u.test(advisory.github_advisory_id) &&
  advisory.url === `https://github.com/advisories/${advisory.github_advisory_id}`;

/** The report's advisories, after checking that the audit ran & counted vulnerabilities. */
const readAdvisories = (output: unknown): unknown[] => {
  if (
    !isRecord(output) ||
    "error" in output ||
    !isRecord(output.advisories) ||
    !isRecord(output.metadata) ||
    !isRecord(output.metadata.vulnerabilities)
  ) {
    throw new Error("Dependency audit returned no usable report.");
  }
  const counts = output.metadata.vulnerabilities;
  if (
    SEVERITIES.some(
      (severity) => !Number.isInteger(counts[severity]) || Number(counts[severity]) < 0,
    )
  ) {
    throw new Error("Dependency audit returned invalid vulnerability counts.");
  }
  // Metadata counts include ignored advisories; only the filtered entries honor auditConfig.
  return Object.values(output.advisories);
};

const auditFindings = async (run: CommandRunner): Promise<string[]> => {
  // Audit exits one for findings. Only this call accepts it; unusable JSON still fails below.
  const output: unknown = JSON.parse(
    await run("pnpm", ["audit", "--audit-level=moderate", "--json"], { acceptedExitCodes: [0, 1] }),
  );
  const advisories = readAdvisories(output);
  if (!advisories.every((advisory) => isAdvisory(advisory))) {
    throw new Error("Dependency audit returned an unrecognized advisory.");
  }
  return advisories
    .filter(({ severity }) => severity !== "info" && severity !== "low")
    .map(
      (advisory) =>
        `Dependency audit: \`${advisory.module_name}\` has a ${advisory.severity} advisory, ` +
        `[${advisory.github_advisory_id}](${advisory.url}): ${advisory.title}.`,
    );
};

const median = (values: number[]): number => {
  const sorted = values.toSorted((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

const seconds = (ms: number) => `${(ms / MS_PER_SECOND).toFixed(1)} s`;

/** Every retry matters, regardless of sample count or whether the final attempt passed. */
const retryFindings = (samples: TimingSample[]): string[] => {
  const findings = samples.flatMap(({ files }) =>
    files.flatMap(({ file, project, retries = [] }) =>
      retries.map(
        ({ name, retryCount, state }) =>
          `Vitest retry: [${project}] \`${file}\` > ${name} retried ${retryCount} time(s), ended ${state}`,
      ),
    ),
  );
  return [...Map.groupBy(findings, (finding) => finding)].map(
    ([finding, occurrences]) => `${finding} (${occurrences.length} recent runs).`,
  );
};

/** The files whose median time is over their warning line, slowest first. */
const slowFileFindings = (samples: TimingSample[]): string[] => {
  const durations = Map.groupBy(
    samples.flatMap(({ files }) => files),
    ({ file }) => file,
  );
  return [...durations]
    .filter(([, timings]) => timings.length >= MINIMUM_SAMPLES)
    .map(([file, timings]) => ({
      file,
      medianMs: median(timings.map(({ durationMs }) => durationMs)),
      warnMs: fileLimits(file).warnMs,
    }))
    .filter(({ medianMs, warnMs }) => medianMs > warnMs)
    .toSorted((left, right) => right.medianMs - left.medianMs)
    .map(
      ({ file, medianMs, warnMs }) =>
        `\`${file}\` has a median of ${seconds(medianMs)}, over its ${warnMs / MS_PER_SECOND} s line.`,
    );
};

const timingFindings = (samples: TimingSample[]): string[] => {
  const wallMs = median(samples.map(({ elapsedMs }) => elapsedMs));
  return [
    ...(wallMs > WALL_LINE_MS
      ? [
          `The Vitest step's median wall time is ${seconds(wallMs)}, over its ${WALL_LINE_MS / MS_PER_SECOND} s line.`,
        ]
      : []),
    ...slowFileFindings(samples),
  ];
};

/** Comments on the issue that its checks recovered, then closes it. */
const closeIssue = async (run: CommandRunner, issue: number, lines: string[]): Promise<void> => {
  await run("gh", ["issue", "comment", String(issue), "--body-file", "-"], {
    input: lines.join("\n"),
  });
  await run("gh", ["issue", "close", String(issue)]);
};

/**
 * The timing findings in the open report. Reports have a flat bullet list, so this drops the
 * advisories & status notes, which every run refreshes.
 */
const openTimingFindings = (body: string): string[] =>
  body
    .split(/\r?\n/u)
    .filter(
      (line) =>
        line.startsWith("- ") &&
        !line.startsWith("- Dependency audit:") &&
        !line.startsWith("- Timing report "),
    )
    .map((line) => line.slice(2));

const nightlyBody = (findings: string[], workflowUrl: string): string =>
  [
    MARKER,
    "These findings track repository health. Dependency advisories also block pull requests that change dependencies or the CI workflow. The nightly CI run updates this issue & closes it once all checks are clear.",
    "",
    ...findings.map((finding) => `- ${finding}`),
    "",
    `[Workflow run](${workflowUrl})`,
    "",
    "Agent: claude-code",
  ].join("\n");

const synchronizeNightlyIssue = async (options: {
  findings: string[];
  /** Keep the open report's timing findings, because this run's timing data is incomplete. */
  preserveTimingFindings?: boolean;
  run: CommandRunner;
  workflowUrl: string;
}): Promise<void> => {
  const { run, workflowUrl } = options;
  const issue = await findMarkedIssue(run, { marker: MARKER, title: TITLE, type: ISSUE_TYPE });
  const retained =
    options.preserveTimingFindings === true ? openTimingFindings(issue?.body ?? "") : [];
  const findings = [...new Set([...options.findings, ...retained])];
  if (findings.length > 0) {
    const args =
      issue === undefined
        ? ["issue", "create", "--title", TITLE, "--type", ISSUE_TYPE, "--body-file", "-"]
        : ["issue", "edit", String(issue.number), "--body-file", "-"];
    await run("gh", args, { input: nightlyBody(findings, workflowUrl) });
  } else if (issue !== undefined) {
    const link = `[Workflow run](${workflowUrl})`;
    const lines = ["The nightly report is clear.", "", link, "", "Agent: claude-code"];
    await closeIssue(run, issue.number, lines);
  }
};

/** Main's recent pushes whose timing artifact GitHub still keeps. */
const retainedRuns = async (run: CommandRunner): Promise<ListedRun[]> => {
  // Only pushes to main: they run the same suite, without the coverage that slows nightly runs.
  // Twice the runs wanted, since a cancelled run has no artifact.
  const listing = await run("gh", [
    "run",
    "list",
    "--workflow=ci.yml",
    "--branch=main",
    "--event=push",
    `--limit=${SAMPLE_RUNS * 2}`,
    "--json=databaseId,conclusion,createdAt",
  ]);
  const oldestMs = Date.now() - TIMING_RETENTION_DAYS * MS_PER_DAY;
  const runs = parseJson(listing, "gh run list", listedRuns);
  // Main always has past pushes, even when it's quiet, so an empty list means the query is wrong.
  if (runs.length === 0) {
    throw new Error("No pushes to main were listed for the timing report.");
  }
  return runs.filter(({ createdAt }) => Date.parse(createdAt) > oldestMs);
};

/** One run's timing sample, or `undefined`, with a warning, when it can't be read. */
const downloadSample = async (
  run: CommandRunner,
  runId: number,
): Promise<TimingSample | undefined> => {
  const directory = mkdtempSync(join(tmpdir(), "vitest-timings-"));
  try {
    const artifact = [`--name=${TIMING_ARTIFACT}`, `--dir=${directory}`];
    await run("gh", ["run", "download", String(runId), ...artifact]);
    const text = readFileSync(join(directory, "timings.json"), "utf8");
    return parseJson(text, "timings.json", timingSample);
  } catch (error) {
    console.warn(`Skipping run ${runId}: ${String(error)}`);
    return undefined;
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
};

/** `unreadableRuns` counts passing runs whose artifact should still exist but couldn't be read. */
const recentSamples = async (
  run: CommandRunner,
): Promise<{ samples: TimingSample[]; unreadableRuns: number }> => {
  const samples: TimingSample[] = [];
  let unreadableRuns = 0;
  for (const { conclusion, databaseId } of await retainedRuns(run)) {
    if (samples.length === SAMPLE_RUNS) {
      break;
    }
    // oxlint-disable-next-line no-await-in-loop -- one at a time, so it stops downloading once it has enough samples
    const sample = await downloadSample(run, databaseId);
    if (sample) {
      samples.push(sample);
    } else if (conclusion === "success") {
      unreadableRuns += 1;
    }
  }
  return { samples, unreadableRuns };
};

interface ReportContext {
  run: CommandRunner;
  workflowUrl: string;
}

/** Updates the issue, keeping its timing findings, when there's something else to report. */
const reportIncomplete = async (
  findings: string[],
  note: string,
  context: ReportContext,
): Promise<void> => {
  if (findings.length > 0) {
    await synchronizeNightlyIssue({
      ...context,
      findings: [...findings, note],
      preserveTimingFindings: true,
    });
  }
};

/** Main's recent samples. If they can't be listed, the advisories still reach the issue first. */
const samplesAfterAudit = async (
  advisories: string[],
  context: ReportContext,
): ReturnType<typeof recentSamples> => {
  try {
    return await recentSamples(context.run);
  } catch (error) {
    const note = "Timing report unavailable: main’s recent runs could not be read.";
    await reportIncomplete(advisories, note, context);
    throw error;
  }
};

const reportNightly = async (options: {
  run?: CommandRunner;
  workflowUrl: string;
}): Promise<void> => {
  const { run = defaultCommandRunner, workflowUrl } = options;
  const context = { run, workflowUrl };
  const advisories = await auditFindings(run);
  const { samples, unreadableRuns } = await samplesAfterAudit(advisories, context);
  // Advisories & retries don't depend on enough samples for medians.
  const findings = [...advisories, ...retryFindings(samples)];
  if (samples.length >= MINIMUM_SAMPLES) {
    await synchronizeNightlyIssue({
      ...context,
      findings: [...findings, ...timingFindings(samples)],
    });
  } else {
    // Too few runs to trust a median. An incomplete check can't close an issue.
    const note = `Timing report incomplete: only ${samples.length} readable samples; existing timing findings have not been rechecked.`;
    await reportIncomplete(findings, note, context);
    warnTooFewSamples(samples.length, unreadableRuns);
  }
};

const warnTooFewSamples = (samples: number, unreadableRuns: number): void => {
  // Every download failing means the report is broken, such as by a missing permission or a renamed
  // artifact, so it fails instead of going dark. With no recent pushes, there's nothing to read.
  if (samples === 0 && unreadableRuns > 0) {
    throw new Error("No timing samples: main's recent runs had no readable timing artifact.");
  }
  console.warn(`Only ${samples} recent timing samples; skipping timing findings.`);
};

const MAX_ERRORS = 10;
const MAX_ERROR_LENGTH = 2000;

const summarizePlaywrightReport = (report: unknown): string[] => {
  const errors: string[] = [];
  collectErrors(report, errors);
  return [...new Set(errors)].slice(0, MAX_ERRORS).map((error) => error.slice(0, MAX_ERROR_LENGTH));
};

const collectErrors = (value: unknown, errors: string[]): void => {
  if (Array.isArray(value)) {
    for (const entry of value) {
      collectErrors(entry, errors);
    }
    return;
  }
  if (!isRecord(value)) {
    return;
  }
  if (typeof value.message === "string" && value.message.includes("Accessibility violations")) {
    errors.push(value.message);
  }
  for (const nested of Object.values(value)) {
    collectErrors(nested, errors);
  }
};

/** The report's accessibility failures. Throws when the suite failed for another reason. */
const accessibilityFailures = (result: string, report: unknown): string[] => {
  if (result !== "failure" || report === undefined) {
    throw new Error("Accessibility setup failed without a usable Playwright report");
  }
  const failures = summarizePlaywrightReport(report);
  if (failures.length === 0) {
    throw new Error("Playwright failed without an accessibility assertion in its report");
  }
  return failures;
};

const accessibilityBody = (failures: string[], workflowUrl: string): string =>
  [
    ACCESSIBILITY_MARKER,
    "The scheduled browser accessibility suite found a regression.",
    "",
    ...failures.map((failure) => `\`\`\`text\n${failure}\n\`\`\``),
    "",
    `[Workflow run](${workflowUrl})`,
    "Artifact: `accessibility-report-*`",
    "Reproduce: `pnpm run test:accessibility`",
    "",
    "Agent: codex",
  ].join("\n");

const synchronizeAccessibilityIssue = async (options: {
  /** CI skipped the suites on purpose, because main's latest commit already ran them. */
  quiet?: boolean;
  report?: unknown;
  result: string;
  run?: CommandRunner;
  workflowUrl: string;
}): Promise<void> => {
  const { result, run = defaultCommandRunner, workflowUrl } = options;
  // With nothing new to report, an open issue stays as it is.
  if (options.quiet === true && result === "skipped") {
    return;
  }
  const label = { marker: ACCESSIBILITY_MARKER, title: ACCESSIBILITY_TITLE, type: "Bug" };
  const issue = await findMarkedIssue(run, label);
  if (result !== "success") {
    const body = accessibilityBody(accessibilityFailures(result, options.report), workflowUrl);
    const args =
      issue === undefined
        ? ["issue", "create", "--title", ACCESSIBILITY_TITLE, "--type", "Bug", "--body-file", "-"]
        : ["issue", "comment", String(issue.number), "--body-file", "-"];
    await run("gh", args, { input: body });
  } else if (issue !== undefined) {
    await closeIssue(run, issue.number, [
      "The scheduled accessibility suite has recovered.",
      "",
      `[Workflow run](${workflowUrl})`,
      "",
      "Agent: codex",
    ]);
  }
};

const reportAccessibility = async (workflowUrl: string): Promise<void> => {
  const result = process.env.ACCESSIBILITY_RESULT ?? "";
  let report: unknown;
  if (result === "failure") {
    const reports: unknown[] = [];
    for await (const path of glob(
      "playwright-shard-reports/*/.playwright-artifacts/results.json",
    )) {
      reports.push(JSON.parse(await readFile(path, "utf8")));
    }
    report = reports;
  }
  const quiet = process.env.QUIET_NIGHT === "true";
  await synchronizeAccessibilityIssue({ quiet, report, result, workflowUrl });
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const workflowUrl = process.env.WORKFLOW_URL ?? "";
  // Each report still runs when the other fails, and the job fails if either did.
  const results = await Promise.allSettled([
    reportAccessibility(workflowUrl),
    reportNightly({ workflowUrl }),
  ]);
  const failures = results.filter((result) => result.status === "rejected");
  for (const { reason } of failures) {
    console.error(reason);
  }
  if (failures.length > 0) {
    process.exitCode = 1;
  }
}

export {
  auditFindings,
  recentSamples,
  reportNightly,
  retryFindings,
  summarizePlaywrightReport,
  synchronizeAccessibilityIssue,
  synchronizeNightlyIssue,
  TIMING_ARTIFACT,
  TIMING_RETENTION_DAYS,
  timingFindings,
};
export type { TimingSample };
