import "#scripts/lib/require-pinned-node";
import { pathToFileURL } from "node:url";

import type { CommandRunner } from "#scripts/lib/github-issue";
import { defaultCommandRunner, findMarkedIssue } from "#scripts/lib/github-issue";
import { closeIssue, reportAccessibility } from "#scripts/nightly-report/accessibility";
import {
  MINIMUM_SAMPLES,
  auditFindings,
  retryFindings,
  timingFindings,
} from "#scripts/nightly-report/findings";
import { recentSamples } from "#scripts/nightly-report/samples";

const MARKER = "<!-- mistria-nightly-report -->";

const TITLE = "Nightly CI report";

const ISSUE_TYPE = "Task";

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

const nightlyBody = (findings: readonly string[], workflowUrl: string): string =>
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

const synchronizeNightlyIssue = async (
  options: Readonly<{
    findings: readonly string[];
    /** Keep the open report's timing findings, because this run's timing data is incomplete. */
    preserveTimingFindings?: boolean;
    run: CommandRunner;
    workflowUrl: string;
  }>,
): Promise<void> => {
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

interface ReportContext {
  readonly run: CommandRunner;
  readonly workflowUrl: string;
}

/** Updates the issue, keeping its timing findings, when there's something else to report. */
const reportIncomplete = async (
  findings: readonly string[],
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
  advisories: readonly string[],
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

const reportNightly = async (
  options: Readonly<{
    run?: CommandRunner;
    workflowUrl: string;
  }>,
): Promise<void> => {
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
export { reportNightly, synchronizeNightlyIssue };
