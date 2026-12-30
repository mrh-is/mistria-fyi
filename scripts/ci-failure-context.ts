import "#scripts/lib/require-pinned-node";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

import { hasText } from "#lib/utils/has-text.ts";
import { arrayOf, number, object, parseJson, string } from "#scripts/lib/check-json";
import { defaultCommandRunner } from "#scripts/lib/github-issue";
import type { CommandRunner } from "#scripts/lib/github-issue";

interface RunJobs {
  readonly jobs: readonly { readonly conclusion: string; readonly name: string }[];
}

interface MainRun {
  readonly conclusion: string;
  readonly databaseId: number;
}

const runJobs = object<RunJobs>({
  jobs: arrayOf(object<RunJobs["jobs"][number]>({ conclusion: string, name: string })),
});
const mainRuns = arrayOf(object<MainRun>({ conclusion: string, databaseId: number }));

const failedJobs = async (
  run: CommandRunner,
  repository: string,
  runId: string,
): Promise<string[]> => {
  const args = ["run", "view", runId, "--repo", repository, "--json", "jobs"];
  const { jobs } = parseJson(await run("gh", args), "gh run view", runJobs);
  return jobs.filter(({ conclusion }) => conclusion === "failure").map(({ name }) => name);
};

/** `main`'s latest completed push run that wasn't cancelled, if it failed. */
const failedMainRun = async (
  run: CommandRunner,
  repository: string,
): Promise<MainRun | undefined> => {
  const filters = ["--workflow", "ci.yml", "--branch", "main", "--event", "push"];
  const output = ["--status", "completed", "--limit", "100", "--json", "databaseId,conclusion"];
  const args = ["run", "list", "--repo", repository, ...filters, ...output];
  const runs = parseJson(await run("gh", args), "gh run list", mainRuns);
  // The `gh` CLI lists newest first. Never reach past a green run to find an older matching
  // failure.
  const latest = runs.find(({ conclusion }) => conclusion !== "cancelled");
  return latest?.conclusion === "failure" ? latest : undefined;
};

const sharedFailureReport = (repository: string, main: MainRun, names: readonly string[]): string =>
  [
    "## Shared CI failures",
    "",
    "These jobs are also failing on `main`’s latest completed, non-cancelled push:",
    "",
    ...names.map((name) => `- ${name.replaceAll(/[\\`*_<>[\]\r\n]/gu, String.raw`\$&`)}`),
    "",
    `[Main’s run](https://github.com/${repository}/actions/runs/${main.databaseId})`,
    "",
    "A matching job name doesn’t establish a shared cause. All check results remain unchanged.",
    "",
  ].join("\n");

const compareWithMain = async (
  run: CommandRunner,
  repository: string,
  runId: string,
): Promise<string> => {
  const failures = await failedJobs(run, repository, runId);
  const jobFailures = failures.filter((name) => name !== "CI passed");
  const main = jobFailures.length === 0 ? undefined : await failedMainRun(run, repository);
  if (main === undefined) {
    return "";
  }
  const failedOnMain = new Set(await failedJobs(run, repository, String(main.databaseId)));
  const matches = jobFailures.filter((name) => failedOnMain.has(name));
  return matches.length === 0 ? "" : sharedFailureReport(repository, main, matches);
};

/** A job name match is context for an investigation, never evidence that a PR is safe. */
const summarizeFailureContext = async (
  options: Readonly<{
    repository: string;
    run?: CommandRunner;
    runId: string;
  }>,
): Promise<string> => {
  try {
    return await compareWithMain(
      options.run ?? defaultCommandRunner,
      options.repository,
      options.runId,
    );
  } catch (error) {
    console.warn("Couldn’t compare CI failures with main:", error);
    return "";
  }
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // Reporting must never interfere with the aggregate result, including when summary writes fail.
  try {
    const summary = await summarizeFailureContext({
      repository: process.env.GITHUB_REPOSITORY ?? "",
      runId: process.env.GITHUB_RUN_ID ?? "",
    });
    if (summary && hasText(process.env.GITHUB_STEP_SUMMARY)) {
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
    }
  } catch (error) {
    console.warn("Couldn’t write CI failure context:", error);
  }
}

export { summarizeFailureContext };
