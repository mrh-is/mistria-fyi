/**
 * Machine doctor: reports whether this machine meets the prerequisites in docs/machine-setup.md.
 * It is read-only. It never installs, configures, or authenticates, and it never prints or validates
 * credentials: the login probes inspect an exit code only, & the R2 token check only whether names
 * are set. Plain Node with no dependencies, so it runs before
 * `pnpm install` (and before pnpm exists): `node scripts/machine-doctor.ts`. There is deliberately no
 * pnpm script for it: `pnpm run` would verify (or install) dependencies first and substitute the
 * devEngines runtime for the shell's own Node, which is the version this script must check.
 *
 * Checks are grouped into sections by work area. `--for browser,pipeline` checks core plus the named
 * sections; with no flag every section runs.
 */
import { fileURLToPath } from "node:url";

import { hasText } from "#lib/utils/has-text.ts";
import {
  checkGameAssets,
  checkOpAgent,
  checkPnpmStore,
  checkR2Token,
} from "#scripts/machine-doctor/asset-checks";
import type { CheckResult, CheckStatus, Environment } from "#scripts/machine-doctor/check";
import { realEnvironment } from "#scripts/machine-doctor/environment";
import { checkGh, checkGit } from "#scripts/machine-doctor/git-checks";
import { checkPlaywright } from "#scripts/machine-doctor/playwright-check";
import {
  checkDependencies,
  checkNode,
  checkPnpm,
  checkShellcheck,
} from "#scripts/machine-doctor/runtime-checks";

/** Work areas. Core always runs; the rest are needed only for specific work. */
const SECTIONS = {
  browser: {
    checks: (machine: Environment): CheckResult[] => [checkPlaywright(machine)],
    title: "Browser tests (accessibility & PWA suites)",
  },
  core: {
    checks: (machine: Environment): CheckResult[] => {
      const store = checkPnpmStore(machine);
      return [
        checkNode(machine),
        checkPnpm(machine),
        checkDependencies(machine),
        ...checkGit(machine),
        ...checkGh(machine),
        checkShellcheck(machine),
        ...(store ? [store] : []),
      ];
    },
    title: "Core (every contributor)",
  },
  pipeline: {
    checks: (machine: Environment): CheckResult[] => [checkGameAssets(machine)],
    title: "Pipeline (game files)",
  },
  release: {
    checks: (machine: Environment): CheckResult[] => [checkOpAgent(machine), checkR2Token(machine)],
    title: "Release (R2 uploads)",
  },
} as const;

type Section = keyof typeof SECTIONS;

/** Report order, which object keys can't carry because the linter sorts them. */
const SECTION_NAMES: readonly Section[] = ["core", "browser", "pipeline", "release"];

interface SectionReport {
  readonly results: readonly CheckResult[];
  readonly section: Section;
  /** True for a section left out by --for; its (empty) results never affect the exit status. */
  readonly skipped: boolean;
}

const usageError = (problem: string): Error =>
  new Error(
    `${problem}\nusage: node scripts/machine-doctor.ts [--for <section>[,<section>...]]; sections: ${SECTION_NAMES.join(", ")}`,
  );

/** The value of `--for a,b` or `--for=a,b`, when it's the only argument. */
const forValue = ([flag = "", ...rest]: readonly string[]): string | undefined => {
  if (flag.startsWith("--for=")) {
    return rest.length === 0 ? flag.slice("--for=".length) : undefined;
  }
  return flag === "--for" && rest.length === 1 ? rest[0] : undefined;
};

/**
 * Reads `--for a,b` or `--for=a,b` from the arguments after the script path. Core is always
 * included; no flag selects every section. Throws on unknown sections or arguments.
 */
const parseSections = (args: readonly string[]): Section[] => {
  if (args.length === 0) {
    return [...SECTION_NAMES];
  }
  const value = forValue(args);
  if (value === undefined) {
    throw usageError(`unexpected arguments: ${args.join(" ")}`);
  }
  const names = value
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);
  const unknown = names.filter((name) => !Object.hasOwn(SECTIONS, name));
  if (names.length === 0 || unknown.length > 0) {
    throw usageError(
      names.length === 0 ? "no section named" : `unknown section: ${unknown.join(", ")}`,
    );
  }
  return SECTION_NAMES.filter((name) => name === "core" || names.includes(name));
};

const runChecks = (
  machine: Environment,
  selected: readonly Section[] = SECTION_NAMES,
): SectionReport[] =>
  SECTION_NAMES.map((section) =>
    selected.includes(section)
      ? { results: SECTIONS[section].checks(machine), section, skipped: false }
      : { results: [], section, skipped: true },
  );

/** Exit status: nonzero while any check is missing or wrong; manual steps never fail the run. */
const exitCode = (reports: readonly SectionReport[]): number =>
  reports.some(({ results }) =>
    results.some((result) => result.status === "missing" || result.status === "wrong"),
  )
    ? 1
    : 0;

const CHECK_MARKS: Record<CheckStatus, string> = {
  manual: "[todo]   ",
  missing: "[missing]",
  ok: "[ok]     ",
  wrong: "[wrong]  ",
};

const formatSection = ({ results, section }: SectionReport): string =>
  [
    `${SECTIONS[section].title}:`,
    ...results.flatMap((result) => [
      `${CHECK_MARKS[result.status]} ${result.label}: ${result.detail}`,
      ...(result.status !== "ok" && hasText(result.fix) ? [`          fix: ${result.fix}`] : []),
    ]),
  ].join("\n");

const formatVerdict = (results: readonly CheckResult[]): string => {
  const problems = results.filter(
    ({ status }) => status === "missing" || status === "wrong",
  ).length;
  const todo = results.some(({ status }) => status === "manual")
    ? " Steps marked [todo] are manual; see docs/machine-setup.md."
    : "";
  return problems === 0
    ? `All checked prerequisites pass.${todo}`
    : `${problems} prerequisite(s) need attention. This script changes nothing; follow docs/machine-setup.md.`;
};

const formatReport = (reports: readonly SectionReport[]): string => {
  const checked = reports.filter((report) => !report.skipped);
  const skipped = reports.filter((report) => report.skipped).map((report) => report.section);
  return [
    ...checked.map((report) => formatSection(report)),
    ...(skipped.length > 0
      ? [`Skipped: ${skipped.join(", ")}. Name a section in --for to check it.`]
      : []),
    formatVerdict(checked.flatMap(({ results }) => results)),
  ].join("\n\n");
};

if (process.argv[1] && import.meta.filename === process.argv[1]) {
  let sections: Section[] | undefined;
  try {
    sections = parseSections(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 2;
  }
  if (sections) {
    const root = fileURLToPath(new URL("..", import.meta.url));
    const reports = runChecks(realEnvironment(root), sections);
    console.log(formatReport(reports));
    process.exitCode = exitCode(reports);
  }
}
export { exitCode, formatReport, parseSections, runChecks, SECTION_NAMES, SECTIONS };
export type { Section, SectionReport };
