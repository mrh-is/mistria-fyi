import { glob, readFile } from "node:fs/promises";

import type { Mutable } from "#lib/utils/mutable.js";
import type { CommandRunner } from "#scripts/lib/github-issue";
import { defaultCommandRunner, findMarkedIssue } from "#scripts/lib/github-issue";
import { isRecord } from "#scripts/nightly-report/findings";

// An accessibility regression is a product bug, so it keeps its own issue instead of a line in the nightly report.
const ACCESSIBILITY_MARKER = "<!-- mistria-accessibility-monitor -->";

const ACCESSIBILITY_TITLE = "Automated accessibility regression detected";

/** Comments on the issue that its checks recovered, then closes it. */
const closeIssue = async (
  run: CommandRunner,
  issue: number,
  lines: readonly string[],
): Promise<void> => {
  await run("gh", ["issue", "comment", String(issue), "--body-file", "-"], {
    input: lines.join("\n"),
  });
  await run("gh", ["issue", "close", String(issue)]);
};

const MAX_ERRORS = 10;

const MAX_ERROR_LENGTH = 2000;

const summarizePlaywrightReport = (report: unknown): string[] => {
  const errors: string[] = [];
  collectErrors(report, errors);
  return [...new Set(errors)].slice(0, MAX_ERRORS).map((error) => error.slice(0, MAX_ERROR_LENGTH));
};

const collectErrors = (value: unknown, errors: Mutable<string[]>): void => {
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

const accessibilityBody = (failures: readonly string[], workflowUrl: string): string =>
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

const synchronizeAccessibilityIssue = async (
  options: Readonly<{
    /** CI skipped the suites on purpose, because main's latest commit already ran them. */
    quiet?: boolean;
    report?: unknown;
    result: string;
    run?: CommandRunner;
    workflowUrl: string;
  }>,
): Promise<void> => {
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

export {
  closeIssue,
  reportAccessibility,
  summarizePlaywrightReport,
  synchronizeAccessibilityIssue,
};
