/**
 * Turns Vitest's `coverage/coverage-summary.json` (the v8 provider's `json-summary` reporter) into
 * Markdown for the CI job summary: one row per covered area, the total, and the least-covered
 * files. Run with `node scripts/coverage-summary.ts >> "$GITHUB_STEP_SUMMARY"` after
 * `pnpm run test:coverage`.
 */
import "#scripts/lib/require-pinned-node";
import { readFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { FULL_PERCENT } from "#lib/utils/units.ts";
import { number, object, parseJson, recordOf } from "#scripts/lib/check-json";
import type { Check } from "#scripts/lib/check-json";
import { toPosixPath } from "#scripts/lib/paths";

interface Metric {
  readonly covered: number;
  /** Istanbul writes "Unknown" when there was nothing to measure. */
  readonly pct: "Unknown" | number;
  readonly total: number;
}

interface FileCoverage {
  readonly branches: Metric;
  readonly functions: Metric;
  readonly lines: Metric;
  readonly statements: Metric;
}

type CoverageSummary = Readonly<Record<string, FileCoverage>>;

const percentage: Check<Metric["pct"]> = (value, path) =>
  value === "Unknown" ? value : number(value, path);
const checkMetric = object<Metric>({ covered: number, pct: percentage, total: number });
const coverageSummary = recordOf(
  object<FileCoverage>({
    branches: checkMetric,
    functions: checkMetric,
    lines: checkMetric,
    statements: checkMetric,
  }),
);

/** The areas `vite.config.vitest.ts` measures, in the order the table lists them. */
const AREAS = ["src/lib/engine/", "src/lib/stores/", "pipeline/src/"] as const;
const METRICS = ["lines", "branches", "functions", "statements"] as const;
const LOWEST_FILE_COUNT = 10;

const percent = (covered: number, total: number): string =>
  `${total === 0 ? FULL_PERCENT : Number(((covered / total) * FULL_PERCENT).toFixed(1))}%`;

const cell = ({ covered, total }: Pick<Metric, "covered" | "total">): string =>
  `${percent(covered, total)} (${covered}/${total})`;

const sumMetrics = (files: readonly FileCoverage[]): Record<(typeof METRICS)[number], Metric> => {
  const sum = (metric: (typeof METRICS)[number]) => {
    const covered = files.reduce((total, file) => total + file[metric].covered, 0);
    const total = files.reduce((count, file) => count + file[metric].total, 0);
    return { covered, pct: 0, total };
  };
  return {
    branches: sum("branches"),
    functions: sum("functions"),
    lines: sum("lines"),
    statements: sum("statements"),
  };
};

/** Nothing to cover counts as fully covered, as it does in `percent`. */
const sortValue = ({ pct }: Metric): number => (pct === "Unknown" ? FULL_PERCENT : pct);

const row = (label: string, coverage: Readonly<Record<(typeof METRICS)[number], Metric>>): string =>
  `| ${label} | ${METRICS.map((metric) => cell(coverage[metric])).join(" | ")} |`;

const formatCoverageSummary = (summary: CoverageSummary, root: string): string => {
  const files = Object.entries(summary)
    .filter(([path]) => path !== "total")
    // Areas are written with `/`, so normalize Windows separators before grouping.
    .map(([path, coverage]) => ({ coverage, path: toPosixPath(relative(root, path)) }));

  const areaRows = AREAS.map((area) =>
    row(
      `\`${area}\``,
      sumMetrics(files.filter(({ path }) => path.startsWith(area)).map(({ coverage }) => coverage)),
    ),
  );
  const totalRow = "total" in summary ? [row("**Total**", summary.total)] : [];

  const lowest = files
    .toSorted((first, second) => sortValue(first.coverage.lines) - sortValue(second.coverage.lines))
    .slice(0, LOWEST_FILE_COUNT)
    .map(({ coverage, path }) => `| \`${path}\` | ${cell(coverage.lines)} |`);

  return [
    "## Coverage",
    "",
    "Reported for the domain logic, stores, & pipeline; not a gate.",
    "",
    "| Area | Lines | Branches | Functions | Statements |",
    "| --- | --- | --- | --- | --- |",
    ...areaRows,
    ...totalRow,
    "",
    "<details>",
    `<summary>${LOWEST_FILE_COUNT} least-covered files by lines</summary>`,
    "",
    "| File | Lines |",
    "| --- | --- |",
    ...lowest,
    "",
    "</details>",
    "",
  ].join("\n");
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = resolve(import.meta.dirname, "..");
  const summary = parseJson(
    readFileSync(resolve(root, "coverage/coverage-summary.json"), "utf8"),
    "coverage-summary.json",
    coverageSummary,
  );
  process.stdout.write(formatCoverageSummary(summary, root));
}

export { coverageSummary, formatCoverageSummary };
export type { CoverageSummary, FileCoverage };
