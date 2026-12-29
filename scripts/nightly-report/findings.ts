import { MS_PER_SECOND } from "#lib/utils/units.ts";
import type { CommandRunner } from "#scripts/lib/github-issue";
import type { TimingSample } from "#scripts/nightly-report/samples";
import { fileLimits } from "#scripts/vitest-timings";

// Pull requests don't fail on wall time, so this line is what catches the suite growing. Main's
// step took 73-119 s, with a median of about 90 s, when this was set (#13).
const WALL_LINE_MS = 120_000;

const MINIMUM_SAMPLES = 3;

const SEVERITIES = ["info", "low", "moderate", "high", "critical"] as const;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

interface Advisory {
  readonly github_advisory_id: string;
  readonly module_name: string;
  readonly severity: string;
  readonly title: string;
  readonly url: string;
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

const median = (values: readonly number[]): number => {
  const sorted = values.toSorted((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

const seconds = (ms: number) => `${(ms / MS_PER_SECOND).toFixed(1)} s`;

/** Every retry matters, regardless of sample count or whether the final attempt passed. */
const retryFindings = (samples: readonly TimingSample[]): string[] => {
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
const slowFileFindings = (samples: readonly TimingSample[]): string[] => {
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

const timingFindings = (samples: readonly TimingSample[]): string[] => {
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

export { auditFindings, isRecord, MINIMUM_SAMPLES, retryFindings, timingFindings };
