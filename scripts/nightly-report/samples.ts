import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { MS_PER_DAY } from "#lib/utils/units.ts";
import { arrayOf, number, object, parseJson, string } from "#scripts/lib/check-json";
import type { CommandRunner } from "#scripts/lib/github-issue";
import type { FileTiming } from "#scripts/vitest-timings";
import { fileTimings } from "#scripts/vitest-timings";

// One slow runner shouldn't file an issue, so findings compare medians over main's recent pushes,
// for the run as a whole & for each file.
const SAMPLE_RUNS = 10;

const TIMING_ARTIFACT = "vitest-timings";

// Matches the artifact's retention-days in ci.yml. GitHub deletes artifacts after that, so an older
// run has nothing to read.
const TIMING_RETENTION_DAYS = 14;

interface TimingSample {
  readonly elapsedMs: number;
  readonly files: readonly FileTiming[];
}

const timingSample = object<TimingSample>({ elapsedMs: number, files: fileTimings });

interface ListedRun {
  readonly conclusion: string;
  readonly createdAt: string;
  readonly databaseId: number;
}

const listedRuns = arrayOf(
  object<ListedRun>({ conclusion: string, createdAt: string, databaseId: number }),
);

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

export { recentSamples, TIMING_ARTIFACT, TIMING_RETENTION_DAYS };
export type { TimingSample };
