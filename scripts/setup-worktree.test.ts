import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import { planInstall, planLinks } from "./setup-worktree.js";

const script = fileURLToPath(new URL("setup-worktree.ts", import.meta.url));
const directories: string[] = [];

const tearDown = () => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { force: true, recursive: true });
  }
};

const temporaryDirectory = () => {
  const directory = mkdtempSync(join(tmpdir(), "mistria-setup-"));
  directories.push(directory);
  return directory;
};

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8" }).trim();

const commit = (cwd: string, message: string) => {
  git(cwd, "add", ".");
  git(
    cwd,
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.invalid",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "-m",
    message,
  );
};

/**
 * Points the script's pnpm launcher at a fake. Windows environment keys are case-insensitive and
 * pnpm may export `NPM_EXECPATH`, so drop every spelling before setting it.
 */
const withFakePnpm = (pnpm: string): NodeJS.ProcessEnv => {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => key.toLowerCase() !== "npm_execpath"),
  );
  return { ...env, npm_execpath: pnpm };
};

describe(planInstall, () => {
  afterEach(tearDown);

  const codex = { CODEX_THREAD_ID: "fixture" };
  const store = "/Users/test/Library/pnpm/store";

  it("pins install & prepare to an external store for local Codex on macOS", () => {
    expect(planInstall("darwin", { ...codex, pnpm_config_store_dir: store })).toStrictEqual({
      env: {
        pnpm_config_confirm_modules_purge: "false",
        pnpm_config_store_dir: store,
      },
      installArgs: [
        "install",
        "--frozen-lockfile",
        "--store-dir",
        store,
        "--config.confirmModulesPurge=false",
      ],
    });
  });

  it("preserves an explicit store override", () => {
    const plan = planInstall("darwin", {
      ...codex,
      npm_config_store_dir: "/private/tmp/legacy-pnpm-store",
      pnpm_config_store_dir: "/private/tmp/custom-pnpm-store",
    });

    expect(plan.env.pnpm_config_store_dir).toBe("/private/tmp/custom-pnpm-store");
    expect(plan.env).not.toHaveProperty("npm_config_store_dir");
  });

  it.each([undefined, ""])("refuses an unset or empty store (%s)", (value) => {
    expect(() =>
      planInstall("darwin", {
        ...codex,
        npm_config_store_dir: store,
        pnpm_config_store_dir: value,
      }),
    ).toThrow("docs/machine-setup.md");
  });

  it.each(["linux", "win32"] as const)("leaves %s pnpm settings alone", (platform) => {
    expect(planInstall(platform, codex)).toStrictEqual({
      env: {},
      installArgs: ["install", "--frozen-lockfile"],
    });
  });
});

const seedEnvironmentLinkCandidates = (main: string, worktree: string) => {
  writeFileSync(join(main, ".env.example"), "");
  writeFileSync(join(main, ".env.local"), "");
  writeFileSync(join(main, ".env.r2-upload"), "");
  writeFileSync(join(worktree, ".env.example"), "");
};

const seedLinkPlanningEntries = () => {
  const root = temporaryDirectory();
  const main = join(root, "main");
  const worktree = join(root, "worktree");
  mkdirSync(join(main, "pipeline/input"), { recursive: true });
  mkdirSync(join(main, "tests/browser/fixtures/local"), { recursive: true });
  mkdirSync(join(worktree, "tests/browser/fixtures/local"), { recursive: true });
  seedEnvironmentLinkCandidates(main, worktree);
  return { main, worktree };
};

describe(planLinks, () => {
  afterEach(tearDown);

  it("links existing entries & skips missing, tracked, excluded, or already-present ones", () => {
    const { main, worktree } = seedLinkPlanningEntries();

    const plans = planLinks(main, worktree, [
      "pipeline/input/",
      "tests/browser/fixtures/local/",
      ".env",
      ".env.*",
      "!.env.r2-upload",
      ".dev.vars",
      "",
    ]);

    expect(plans).toStrictEqual([
      {
        destination: join(worktree, "pipeline/input"),
        directory: true,
        source: join(main, "pipeline/input"),
      },
    ]);
  });
});

const writeWorktreeSetupInputs = (main: string) => {
  mkdirSync(join(main, "pipeline/input/assets"), { recursive: true });
  writeFileSync(join(main, "pipeline/input/assets/misc.toml"), "version = 1\n");
  writeFileSync(join(main, ".env"), "SECRET=1\n");
};

const commitSharedInputsConfig = (main: string): void => {
  writeFileSync(join(main, ".gitignore"), "pipeline/input/\n.env\n");
  writeFileSync(join(main, ".worktreeinclude"), ".env\r\n.dev.vars\r\n");
  commit(main, "Fixture");
};

const createWorktreeSetupCheckout = () => {
  const root = temporaryDirectory();
  const main = join(root, "main");
  const worktree = join(root, "worktree");
  mkdirSync(main);
  git(main, "init", "-b", "main");
  commitSharedInputsConfig(main);
  writeWorktreeSetupInputs(main);
  git(main, "worktree", "add", "--detach", worktree);
  return { main, root, worktree };
};

/** A main checkout with shared game assets, a CRLF `.worktreeinclude`, a linked worktree, & a fake pnpm. */
const fixture = () => {
  const { root, main, worktree } = createWorktreeSetupCheckout();

  const log = join(root, "pnpm-calls");
  const pnpm = join(root, "fake-pnpm.mjs");
  writeFileSync(
    pnpm,
    `import { appendFileSync } from "node:fs";
appendFileSync(${JSON.stringify(log)}, process.argv.slice(2).join(" ") + "\\n");
const fails = process.env.FAKE_PNPM_FAIL;
process.exitCode = fails && process.argv.slice(2).join(" ").startsWith(fails) ? 1 : 0;
`,
  );
  const run = (env: NodeJS.ProcessEnv = {}) =>
    spawnSync(process.execPath, [script], {
      cwd: worktree,
      encoding: "utf8",
      env: { ...withFakePnpm(pnpm), CODEX_THREAD_ID: "", ...env },
    });
  return { log, main, run, worktree };
};
const publishAgentConfigChanges = (worktree: string, main: string) => {
  for (const directory of [".claude", ".codex", "scripts"]) {
    mkdirSync(join(worktree, directory));
  }
  writeFileSync(join(worktree, ".claude/settings.json"), "{}\n");
  writeFileSync(join(worktree, ".codex/hooks.json"), "{}\n");
  writeFileSync(join(worktree, "scripts/agent-tool-hook.ts"), "export {};\n");
  writeFileSync(join(worktree, "README.md"), "Unrelated change\n");
  commit(worktree, "Update agent configuration");
  git(main, "update-ref", "refs/remotes/origin/main", git(worktree, "rev-parse", "HEAD"));
};

describe("setup-worktree", () => {
  afterEach(tearDown);

  it.skipIf(process.platform !== "darwin")(
    "reports an unset Codex store without a stack trace or side effects",
    () => {
      const { log, run, worktree } = fixture();
      const result = run({ CODEX_THREAD_ID: "fixture", pnpm_config_store_dir: "" });

      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(/^error: pnpm_config_store_dir is unset\./u);
      expect(result.stderr.trim().split("\n")).toHaveLength(1);
      expect(result.stderr).toContain("docs/machine-setup.md");
      expect({
        assetLink: existsSync(join(worktree, "pipeline/input")),
        installLog: existsSync(log),
      }).toStrictEqual({ assetLink: false, installLog: false });
    },
  );

  it("links shared inputs readably, then installs & prepares", () => {
    const { log, main, run, worktree } = fixture();
    const result = run();

    expect(result).toMatchObject({ status: 0, stderr: "" });
    expect(readFileSync(join(worktree, "pipeline/input/assets/misc.toml"), "utf8")).toBe(
      "version = 1\n",
    );
    expect({
      hasDevVars: existsSync(join(worktree, ".dev.vars")),
      hasEnv: existsSync(join(worktree, ".env")),
      pnpmCommands: readFileSync(log, "utf8"),
    }).toStrictEqual({
      hasDevVars: false,
      hasEnv: false,
      pnpmCommands: "install --frozen-lockfile\nrun prepare\n",
    });
    expect(git(main, "worktree", "list", "--porcelain")).not.toContain("prunable");
  });

  it("warns about agent config and hook changes on origin/main without blocking setup", () => {
    const { log, main, run, worktree } = fixture();
    publishAgentConfigChanges(worktree, main);
    const localMain = git(main, "rev-parse", "HEAD");

    const result = run();

    expect([result.status, result.stderr]).toStrictEqual([0, expect.any(String)]);

    for (const warning of [
      "warning:",
      ".claude/settings.json",
      ".codex/hooks.json",
      "scripts/agent-tool-hook.ts",
    ]) {
      expect(result.stderr).toContain(warning);
    }

    expect(result.stderr).not.toContain("README.md");
    expect(readFileSync(log, "utf8")).toBe("install --frozen-lockfile\nrun prepare\n");
    expect(git(main, "rev-parse", "HEAD")).toBe(localMain);
  });

  it("is quiet when origin/main changes only unrelated files", () => {
    const { main, run, worktree } = fixture();
    writeFileSync(join(worktree, "README.md"), "Unrelated change\n");
    commit(worktree, "Update README");
    git(main, "update-ref", "refs/remotes/origin/main", git(worktree, "rev-parse", "HEAD"));

    const result = run();

    expect(result).toMatchObject({ status: 0, stderr: "" });
  });

  it("skips already-linked entries on a rerun", () => {
    const { run } = fixture();

    expect(run().status).toBe(0);

    const rerun = run();

    expect([rerun.status, rerun.stderr]).toStrictEqual([0, expect.any(String)]);
  });

  it("leaves the main checkout's inputs intact when the worktree is force-removed", () => {
    const { main, run, worktree } = fixture();

    expect(run().status).toBe(0);

    git(main, "worktree", "remove", "--force", worktree);
    // Git for Windows unregisters the worktree but leaves junctions behind; Node removes the
    // junction itself rather than following it.
    rmSync(worktree, { force: true, recursive: true });

    expect(existsSync(worktree)).toBe(false);
    expect(readFileSync(join(main, "pipeline/input/assets/misc.toml"), "utf8")).toBe(
      "version = 1\n",
    );
    expect(readFileSync(join(main, ".env"), "utf8")).toBe("SECRET=1\n");
  });

  it.each(["install", "run prepare"])("exits nonzero when %s fails", (step) => {
    const { log, run } = fixture();

    expect(run({ FAKE_PNPM_FAIL: step }).status).toBe(1);
    expect(readFileSync(log, "utf8").startsWith("install --frozen-lockfile\n")).toBe(true);
  });

  it("rejects arguments, such as a flag from a retired hook", () => {
    const { log, worktree } = fixture();
    const result = spawnSync(process.execPath, [script, "--cwd-changed"], {
      cwd: worktree,
      encoding: "utf8",
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("setup takes no arguments");
    expect(existsSync(log)).toBe(false);
  });

  it("refuses to run in the main checkout", () => {
    const { main } = fixture();
    const result = spawnSync(process.execPath, [script], { cwd: main, encoding: "utf8" });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("is the main checkout");
  });
});
