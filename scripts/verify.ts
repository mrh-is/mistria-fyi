// The one executable list of verification steps (ci.yml jobs & the local matrix both read it).
//
// `pnpm run verify` runs CI's non-browser matrix locally, read-only, with live output, & stops on
// the first failure. It never modifies the tree (run `pnpm run lint:fix` yourself first).
// `pnpm run verify -- --step=<name> [script args]` runs exactly one step, which is how each CI job
// runs its steps. Add or change a step in `STEPS` below; `tests/ci-workflow.isolated.test.ts`
// checks that every step with a `job` runs in exactly that job of ci.yml.
//
// Opt-in steps CI cannot run or only runs conditionally:
//   --assets   also run test:pipeline:assets (needs the game assets; CI has none) & test:saves
//              (needs the real saves; CI fetches them from private R2)
//   --browser  also run the Playwright suites (test:accessibility & test:pwa) against a build
//   --all      both of the above
//
// CI runs the default matrix on every pull request, plus the audit, the budgeted test run, the
// stale-translation check (pull requests that touch messages only), & the browser suites (when
// their trigger paths change). Run the matrix locally only for the exceptions in
// docs/agent-verification.md (pipeline/generated-data changes, high-risk surfaces, CI-only
// failures).
// During development, run only the specific test:
//   pnpm exec vitest run path/to/file.test.ts
//
// A Node script so Windows runs it directly: from `cmd.exe`, `bash` can resolve to the WSL
// launcher, which can outlive its child and withhold the exit status (#353).
import "#scripts/lib/require-pinned-node";
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";

import { pnpmCommand } from "#scripts/lib/pnpm-command";

const USAGE =
  "Usage: pnpm run verify [-- --assets] [--browser] [--all]\n" +
  "       pnpm run verify -- --step=<name> [script args]";

/** Which local run includes a step: every run, `--assets`, `--browser`, or none (CI & `--step`). */
type Matrix = "assets" | "browser" | "default" | "none";

/** How a step runs: through pnpm (`pnpm <args>`) or as a script under the running Node. */
interface StepCommand {
  readonly args: readonly string[];
  readonly kind: "node" | "pnpm";
}

interface StepDefinition {
  readonly command: StepCommand;
  readonly env?: Readonly<Record<string, string>>;
  /** The ci.yml job that runs this step, if CI runs it. */
  readonly job?: string;
  readonly matrix: Matrix;
  readonly name: string;
}

interface VerifyStep {
  /** Arguments after `--step=<name>`, passed on to the step. */
  readonly args?: readonly string[];
  readonly env?: Readonly<Record<string, string>>;
  readonly name: string;
}

/** A browser suite reuses the production build already validated earlier in the matrix. */
const SKIP_BUILD = { PLAYWRIGHT_SKIP_BUILD: "true" };

const script = (name: string): StepCommand => ({ args: ["run", name], kind: "pnpm" });

/** The ordered steps. Order matters for the local matrix: later steps reuse the build. */
const STEPS: readonly StepDefinition[] = [
  { command: script("lint"), job: "lint", matrix: "default", name: "lint" },
  {
    command: { args: ["audit", "--audit-level=moderate"], kind: "pnpm" },
    job: "audit",
    matrix: "none",
    name: "audit",
  },
  { command: script("check"), job: "check", matrix: "default", name: "check" },
  { command: script("check:i18n"), job: "check", matrix: "default", name: "check:i18n" },
  { command: script("knip"), job: "check", matrix: "default", name: "knip" },
  // Locally the plain suite; CI runs it as `test:budgets`, which adds per-file timing limits.
  { command: script("test"), matrix: "default", name: "test" },
  {
    command: { args: ["scripts/vitest-timings.ts"], kind: "node" },
    job: "test",
    matrix: "none",
    name: "test:budgets",
  },
  { command: script("build"), job: "build", matrix: "default", name: "build" },
  { command: script("check:routes"), job: "build", matrix: "default", name: "check:routes" },
  { command: script("check:built"), job: "build", matrix: "default", name: "check:built" },
  { command: script("test:pipeline:assets"), matrix: "assets", name: "test:pipeline:assets" },
  // CI fetches the real saves from private R2 first (`pnpm run saves:fetch`); locally they come
  // from the local game files.
  { command: script("test:saves"), job: "saves", matrix: "assets", name: "test:saves" },
  {
    command: script("test:accessibility"),
    env: SKIP_BUILD,
    job: "accessibility",
    matrix: "browser",
    name: "test:accessibility",
  },
  {
    command: script("test:pwa"),
    env: SKIP_BUILD,
    job: "pwa",
    matrix: "browser",
    name: "test:pwa",
  },
];

const toStep = ({ env, name }: StepDefinition, args?: readonly string[]): VerifyStep => ({
  ...(args === undefined ? {} : { args }),
  ...(env === undefined ? {} : { env }),
  name,
});

/** The step that `args[stepFlag]` names. Everything after the flag belongs to the step. */
const planOneStep = (args: readonly string[], stepFlag: number): undefined | VerifyStep[] => {
  const definition = STEPS.find(({ name }) => name === args[stepFlag]?.slice("--step=".length));
  // Matrix flags do not combine with it.
  const leading = args.slice(0, stepFlag).filter((arg) => arg !== "--");
  return definition === undefined || leading.length > 0
    ? undefined
    : [toStep(definition, args.slice(stepFlag + 1))];
};

const MATRIX_FLAGS = new Map<string, readonly Matrix[]>([
  ["--", []],
  ["--all", ["assets", "browser"]],
  ["--assets", ["assets"]],
  ["--browser", ["browser"]],
]);

/** The ordered steps for the given arguments, or `undefined` for an unknown flag or step. */
const planSteps = (args: readonly string[]): undefined | VerifyStep[] => {
  const stepFlag = args.findIndex((arg) => arg.startsWith("--step="));
  if (stepFlag !== -1) {
    return planOneStep(args, stepFlag);
  }
  const matrices = args.map((arg) => MATRIX_FLAGS.get(arg));
  if (matrices.includes(undefined)) {
    return undefined;
  }
  const included = new Set<Matrix | undefined>(["default", ...matrices.flat()]);
  return STEPS.filter(({ matrix }) => included.has(matrix)).map((definition) => toStep(definition));
};

interface StepEnvironment {
  readonly env?: Readonly<NodeJS.ProcessEnv>;
  readonly platform?: NodeJS.Platform;
}

/**
 * The process a step starts. Forwarded arguments are refused when the launch goes through a shell
 * (Windows with no `npm_execpath`, so `cmd.exe` would reinterpret `^`, `&`, & friends in them);
 * run through `pnpm run verify`, which supplies `npm_execpath`, instead.
 */
const stepProcess = (
  definition: StepDefinition,
  forwarded: readonly string[] = [],
  { env = process.env, platform = process.platform }: StepEnvironment = {},
): { args: readonly string[]; command: string; shell: boolean } => {
  const args = [...definition.command.args, ...forwarded];
  if (definition.command.kind === "node") {
    return { args, command: process.execPath, shell: false };
  }
  const launch = pnpmCommand(args, env, platform);
  if (launch.shell && forwarded.length > 0) {
    throw new Error(
      `Cannot pass arguments to ${definition.name} through a shell (${forwarded.join(" ")}); ` +
        "start verify with `pnpm run verify -- --step=<name> …` so pnpm launches it directly.",
    );
  }
  return launch;
};

/** The process to start for a step, or `undefined`, with the reason printed, if there's none. */
const findProcess = (step: VerifyStep): ReturnType<typeof stepProcess> | undefined => {
  const definition = STEPS.find(({ name }) => name === step.name);
  try {
    return definition && stepProcess(definition, step.args);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return undefined;
  }
};

/** Streams each step’s output immediately, including startup & timeout diagnostics. */
const runStep = (step: VerifyStep): Promise<number> => {
  const spec = findProcess(step);
  if (spec === undefined) {
    return Promise.resolve(2);
  }
  const { args, command, shell } = spec;
  const env = { ...process.env, ...step.env };
  const child = spawn(command, args, { env, shell, stdio: "inherit" });
  const { promise, resolve } = Promise.withResolvers<number>();
  child.on("error", (error) => {
    console.error(`Could not start ${step.name}: ${error.message}`);
    resolve(1);
  });
  child.on("close", (code) => {
    resolve(code ?? 1);
  });
  return promise;
};

const runAndReport = async (step: VerifyStep): Promise<number> => {
  console.log(`\n--- ${step.name} ---`);
  const status = await runStep(step);
  console.log(status === 0 ? `✓ ${step.name}` : `✗ ${step.name} (exit ${String(status)})`);
  return status;
};

const main = async (args: readonly string[]): Promise<number> => {
  const steps = planSteps(args);
  if (!steps) {
    console.error(USAGE);
    return 2;
  }
  for (const step of steps) {
    // Steps run in order & stop at the first failure; later steps reuse earlier output (the build).
    // oxlint-disable-next-line no-await-in-loop -- Steps share output, so they run in sequence.
    const status = await runAndReport(step);
    if (status !== 0) {
      return status;
    }
  }
  console.log("\n=== All checks passed ===");
  return 0;
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}

export { planSteps, stepProcess, STEPS };
export type { StepDefinition, VerifyStep };
