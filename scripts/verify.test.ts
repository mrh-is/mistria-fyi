import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import type { StepDefinition } from "./verify.js";
import { STEPS, planSteps, stepProcess } from "./verify.js";

const script = fileURLToPath(new URL("verify.ts", import.meta.url));

const runVerify = (args: string[], failStep = "") => {
  const directory = mkdtempSync(join(tmpdir(), "mistria-verify-"));
  const log = join(directory, "calls");
  const pnpm = join(directory, "fake-pnpm.mjs");
  writeFileSync(
    pnpm,
    `import { appendFileSync } from "node:fs";
const call = process.argv.slice(2).join(" ");
appendFileSync(process.env.VERIFY_TEST_LOG, call + "|" + process.env.PLAYWRIGHT_SKIP_BUILD + "\\n");
if (call === process.env.VERIFY_TEST_FAIL_STEP) process.exitCode = 7;
`,
  );
  // Windows environment keys are case-insensitive and pnpm may export `NPM_EXECPATH`, so drop
  // every spelling before pointing the launcher at the fake.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => key.toLowerCase() !== "npm_execpath"),
  );
  try {
    const result = spawnSync(process.execPath, [script, ...args], {
      encoding: "utf8",
      env: {
        ...env,
        PLAYWRIGHT_SKIP_BUILD: "false",
        VERIFY_TEST_FAIL_STEP: failStep,
        VERIFY_TEST_LOG: log,
        npm_execpath: pnpm,
      },
    });
    return {
      calls: readFileSync(log, "utf8").trim().split("\n"),
      status: result.status,
      stdout: result.stdout,
    };
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
};
const isBrowserTest = (call: string) =>
  call.includes("test:accessibility") || call.includes("test:pwa");

const releaseAfterBothChannels = ({
  errors,
  output,
  release,
}: {
  errors: string;
  output: string;
  release: string;
}): void => {
  if (output.includes("stdout progress") && errors.includes("stderr progress")) {
    writeFileSync(release, "");
  }
};
const runWithBothOutputStreams = async (
  env: Record<string, string | undefined>,
  release: string,
  pnpm: string,
) => {
  const child = spawn(process.execPath, [script], {
    env: { ...env, VERIFY_TEST_RELEASE: release, npm_execpath: pnpm },
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 5000,
  });
  let output = "";
  let errors = "";
  const unlock = (): void => {
    releaseAfterBothChannels({ errors, output, release });
  };
  child.stdout.on("data", (chunk: Buffer) => {
    output += chunk.toString();
    unlock();
  });
  child.stderr.on("data", (chunk: Buffer) => {
    errors += chunk.toString();
    unlock();
  });
  const [status] = (await once(child, "close")) as [null | number];
  return { errors, output, status };
};
const writeStreamingPnpmFixture = () => {
  const directory = mkdtempSync(join(tmpdir(), "mistria-verify-stream-"));
  const pnpm = join(directory, "fake-pnpm.mjs");
  const release = join(directory, "release");
  writeFileSync(
    pnpm,
    `import { existsSync } from "node:fs";
if (process.argv.at(-1) === "lint") {
  console.log("stdout progress");
  console.error("stderr progress");
  const deadline = setTimeout(() => process.exit(7), 1500);
  const timer = setInterval(() => {
    if (existsSync(process.env.VERIFY_TEST_RELEASE)) {
      clearTimeout(deadline);
      clearInterval(timer);
    }
  }, 10);
}
`,
  );
  return { directory, pnpm, release };
};

describe("verify browser build reuse", () => {
  it.each(["--browser", "--all"])("builds once before both suites with %s", (flag) => {
    const { calls, status } = runVerify([flag]);

    expect(status).toBe(0);
    expect(calls.filter((call) => call.startsWith("run build|"))).toStrictEqual([
      "run build|false",
    ]);
    expect(calls.slice(-2)).toStrictEqual(["run test:accessibility|true", "run test:pwa|true"]);
    expect(calls.indexOf("run build|false")).toBeLessThan(
      calls.indexOf("run test:accessibility|true"),
    );
    expect(calls.includes("run test:pipeline:assets|false")).toBe(flag === "--all");
  });

  it("keeps the default matrix free of browser suites", () => {
    const { calls, status } = runVerify([]);

    expect(status).toBe(0);
    expect(calls.some((entry) => isBrowserTest(entry))).toBe(false);
    expect(calls.every((call) => call.endsWith("|false"))).toBe(true);
  });

  it("does not run browser suites after a failed build", () => {
    const { calls, status } = runVerify(["--browser"], "run build");

    expect(status).toBe(7);
    expect(calls.at(-1)).toBe("run build|false");
  });

  it("stops before PWA when accessibility fails", () => {
    const { calls, status } = runVerify(["--browser"], "run test:accessibility");

    expect(status).toBe(7);
    expect(calls.at(-1)).toBe("run test:accessibility|true");
  });

  it("returns the failing step’s exit status", () => {
    const { stdout } = runVerify([], "run check");

    expect(stdout).toContain("✗ check (exit 7)");
    expect(stdout).not.toContain("--- check:i18n ---");
  });

  it("streams both output channels before the step exits, without repeating them", async () => {
    const { directory, pnpm, release } = writeStreamingPnpmFixture();
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([key]) => key.toLowerCase() !== "npm_execpath"),
    );
    try {
      const { output, errors, status } = await runWithBothOutputStreams(env, release, pnpm);

      expect(status).toBe(0);
      expect(output.match(/stdout progress/gu)).toHaveLength(1);
      expect(errors.match(/stderr progress/gu)).toHaveLength(1);
      expect(output).toContain("=== All checks passed ===");
    } finally {
      rmSync(directory, { force: true, recursive: true });
    }
  });

  it("runs exactly one step with --step, passing the rest to the script", () => {
    const { calls, status } = runVerify(["--step=check:i18n"]);

    expect(status).toBe(0);
    expect(calls).toStrictEqual(["run check:i18n|false"]);

    const forwarded = runVerify(["--step=test:accessibility", "--shard=1/2"]);

    expect(forwarded.status).toBe(0);
    expect(forwarded.calls).toStrictEqual(["run test:accessibility --shard=1/2|true"]);

    const audit = runVerify(["--step=audit"]);

    expect(audit.calls).toStrictEqual(["audit --audit-level=moderate|false"]);
  });

  it("returns the failing step's status when a single step fails", () => {
    const { status, stdout } = runVerify(["--step=check"], "run check");

    expect(status).toBe(7);
    expect(stdout).toContain("✗ check (exit 7)");
  });

  it("rejects an unknown step, & matrix flags combined with --step", () => {
    for (const args of [["--step=nope"], ["--assets", "--step=lint"]]) {
      const result = spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });

      expect([args, result.status]).toStrictEqual([args, 2]);
      expect(result.stderr).toContain("--step=<name>");
    }
  });

  it("rejects an unknown flag", () => {
    const result = spawnSync(process.execPath, [script, "--nope"], { encoding: "utf8" });

    expect(result.status).toBe(2);
    expect(result.stderr).toContain("Usage: pnpm run verify");
  });
});

describe(stepProcess, () => {
  const lint = STEPS.find(({ name }) => name === "lint");
  const budgets = STEPS.find(({ name }) => name === "test:budgets");
  if (!lint || !budgets) {
    throw new Error("Expected the lint & test:budgets steps.");
  }

  it("refuses forwarded arguments when the launch goes through a shell", () => {
    expect(() => stepProcess(lint, ["--base", "HEAD^1"], { env: {}, platform: "win32" })).toThrow(
      /Cannot pass arguments to lint through a shell/u,
    );
  });

  it("passes forwarded arguments when pnpm launches directly, or on a platform with no shell", () => {
    const direct = stepProcess(lint, ["--base", "HEAD^1"], {
      env: { npm_execpath: "/pnpm.cjs" },
      platform: "win32",
    });

    expect(direct.shell).toBe(false);
    expect(direct.args).toStrictEqual(["/pnpm.cjs", "run", "lint", "--base", "HEAD^1"]);
    expect(stepProcess(lint, ["--x"], { env: {}, platform: "linux" }).shell).toBe(false);
  });

  it("starts a Node step under the running Node, even where pnpm would need a shell", () => {
    const spec = stepProcess(budgets, ["--x"], { env: {}, platform: "win32" });

    expect(spec).toStrictEqual({
      args: ["scripts/vitest-timings.ts", "--x"],
      command: process.execPath,
      shell: false,
    });
  });

  it("allows no arguments through a shell, as before", () => {
    expect(stepProcess(lint, [], { env: {}, platform: "win32" }).shell).toBe(true);
  });
});

const isPnpmRunStep = ({ command }: StepDefinition) =>
  command.kind === "pnpm" && command.args[0] === "run";

const scriptExists = (command: StepDefinition["command"]) => command.args[0] ?? "";

describe("the step catalog", () => {
  const packageScripts = (
    JSON.parse(readFileSync("package.json", "utf8")) as { scripts: Record<string, string> }
  ).scripts;

  it("has unique step names", () => {
    const names = STEPS.map(({ name }) => name);

    expect(new Set(names).size).toBe(names.length);
  });

  it("runs only package scripts that exist", () => {
    const scripts = STEPS.filter((entry) => isPnpmRunStep(entry)).map(
      ({ command }) => command.args[1],
    );

    expect(Object.keys(packageScripts)).toStrictEqual(expect.arrayContaining(scripts));
  });

  it("runs only Node scripts that exist", () => {
    const nodeSteps = STEPS.filter(({ command }) => command.kind === "node");
    for (const { command, name } of nodeSteps) {
      expect([name, existsSync(scriptExists(command))]).toStrictEqual([name, true]);
    }
  });

  it("keeps the default matrix order, with the browser & asset steps opt-in", () => {
    expect(planSteps([])?.map(({ name }) => name)).toStrictEqual([
      "lint",
      "check",
      "check:i18n",
      "knip",
      "test",
      "build",
      "check:routes",
      "check:built",
    ]);
    expect(planSteps(["--all"])?.map(({ name }) => name)).toStrictEqual([
      "lint",
      "check",
      "check:i18n",
      "knip",
      "test",
      "build",
      "check:routes",
      "check:built",
      "test:pipeline:assets",
      "test:saves",
      "test:accessibility",
      "test:pwa",
    ]);
  });

  it("selects CI-only steps by name, outside the matrix", () => {
    expect(planSteps(["--step=test:budgets"])).toStrictEqual([{ args: [], name: "test:budgets" }]);
    expect(planSteps(["--", "--step=audit"])).toStrictEqual([{ args: [], name: "audit" }]);
    expect(planSteps([])?.map(({ name }) => name)).not.toContain("audit");
  });
});
