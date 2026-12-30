// Sets up an existing linked worktree per AGENTS.md, Worktrees: links the shared directories & the
// `.worktreeinclude` entries from the main checkout, then installs dependencies & runs `prepare`.
// `worktree:new` runs it after creating a worktree; run it directly inside a harness-created
// worktree (e.g. under `.claude/worktrees/`) before editing there. No hook runs it (see
// docs/decisions/2026-11-05-explicit-worktree-setup.md).
// Usage: node scripts/setup-worktree.ts (not a pnpm script: `pnpm run` refuses to start without the
// dependencies this installs).
// It runs on the shell's Node, which may differ from the pin, so it skips the require-pinned-node
// guard: the install it runs downloads the pinned runtime, and every
// later step goes through pnpm, which uses that runtime.
//
// This is a Node script rather than a shell script so it behaves the same under Windows, where
// `bash` from `cmd.exe` can resolve to WSL and Git Bash's `ln -s` copies instead of linking (#353).
import { spawnSync } from "node:child_process";
import {
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  symlinkSync,
} from "node:fs";
import { dirname, join, posix, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { hasText } from "#lib/utils/has-text.ts";
import { hasErrorCode } from "#scripts/lib/check-json";
import { pnpmCommand } from "#scripts/lib/pnpm-command";

interface LinkPlan {
  readonly destination: string;
  readonly directory: boolean;
  readonly source: string;
}

interface InstallPlan {
  readonly env: Readonly<Record<string, string>>;
  readonly installArgs: readonly string[];
}

/**
 * Read-only directories every worktree links from the main checkout. They stay out of
 * `.worktreeinclude`, which harnesses such as Claude Code copy into new worktrees, so the game
 * assets are never duplicated.
 */
const SHARED_DIRECTORIES = ["pipeline/input/"];

const LOCAL_SECRET_PATHS = new Set([".env", ".dev.vars", ".env.r2-upload", ".env.wiki"]);

/**
 * Resolves `.worktreeinclude` lines to the main-checkout entries that exist and aren't already in
 * the worktree. A trailing `/` names a directory; other lines name files, with `*` & `?` globs in
 * their last segment (e.g. `.env.*`). A `!` line excludes the exact path it names, as in
 * `.gitignore` exclusions. Missing sources are skipped rather than linked dangling.
 */
const planLinks = (
  repoRoot: string,
  worktreeDir: string,
  patterns: readonly string[],
): LinkPlan[] => {
  const plans: LinkPlan[] = [];
  const excluded = new Set(
    patterns.flatMap((line) => {
      const pattern = line.trim();
      return pattern.startsWith("!") ? [pattern.slice(1)] : [];
    }),
  );
  const planPattern = (line: string): void => {
    const pattern = line.trim();
    if (!pattern || pattern.startsWith("#") || pattern.startsWith("!")) {
      return;
    }
    const directory = pattern.endsWith("/");
    const relativePaths = directory
      ? [posix.join(pattern, ".")]
      : expandFilePattern(repoRoot, pattern);
    const planPath = (relativePath: string): void => {
      const source = join(repoRoot, relativePath);
      const destination = join(worktreeDir, relativePath);
      if (
        LOCAL_SECRET_PATHS.has(relativePath) ||
        /^\.env\.(?!example$|test$)[^/]+$/u.test(relativePath)
      ) {
        return;
      }
      // Skip files the checkout already tracks (e.g. `.env.example` matches `.env.*`) and entries
      // the harness already copied or a previous run already linked.
      if (!excluded.has(relativePath) && existsSync(source) && !pathExists(destination)) {
        plans.push({ destination, directory, source });
      }
    };
    for (const relativePath of relativePaths) {
      planPath(relativePath);
    }
  };
  for (const line of patterns) {
    planPattern(line);
  }
  return plans;
};

const expandFilePattern = (repoRoot: string, pattern: string): string[] => {
  const parent = posix.dirname(pattern);
  const name = posix.basename(pattern);
  if (!/[*?]/u.test(name)) {
    return [pattern];
  }
  const matcher = new RegExp(
    `^${name
      .replaceAll(/[.+^${}()|[\]\\]/gu, String.raw`\$&`)
      .replaceAll("*", ".*")
      .replaceAll("?", ".")}$`,
    "u",
  );
  try {
    return readdirSync(join(repoRoot, parent))
      .filter((entry) => matcher.test(entry))
      .toSorted()
      .map((entry) => posix.join(parent, entry));
  } catch {
    return [];
  }
};

const pathExists = (path: string): boolean => {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
};

/**
 * Links one entry. Windows directory links are junctions, which need neither administrator rights
 * nor Developer Mode. Windows file symlinks do need one of those, so a refused file symlink falls
 * back to a hard link (same volume as the main checkout).
 */
const linkEntry = (plan: LinkPlan, platform: NodeJS.Platform = process.platform): void => {
  mkdirSync(dirname(plan.destination), { recursive: true });
  if (plan.directory) {
    symlinkSync(plan.source, plan.destination, platform === "win32" ? "junction" : "dir");
    return;
  }
  try {
    symlinkSync(plan.source, plan.destination, "file");
  } catch (error) {
    if (platform !== "win32" || !hasErrorCode(error, "EPERM")) {
      throw error;
    }
    linkSync(plan.source, plan.destination);
  }
};

/**
 * Local Codex retries may cross the sandbox boundary, where pnpm's default store changes. Pin both
 * install & prepare, preserving an explicit external-store override. Do not change cloud/CI or
 * other developers' pnpm settings.
 */
const planInstall = (platform: NodeJS.Platform, env: Readonly<NodeJS.ProcessEnv>): InstallPlan => {
  if (platform !== "darwin" || !hasText(env.CODEX_THREAD_ID)) {
    return { env: {}, installArgs: ["install", "--frozen-lockfile"] };
  }
  const storeDir = env.pnpm_config_store_dir;
  if (!hasText(storeDir)) {
    throw new Error(
      "pnpm_config_store_dir is unset. Set shell_environment_policy.set.pnpm_config_store_dir and sandbox_workspace_write.writable_roots in user-level ~/.codex/config.toml; see docs/machine-setup.md, Codex shells",
    );
  }
  return {
    env: {
      // Only this isolated worktree can have its modules replaced after an earlier failed setup.
      pnpm_config_confirm_modules_purge: "false",
      pnpm_config_store_dir: storeDir,
    },
    installArgs: [
      "install",
      "--frozen-lockfile",
      "--store-dir",
      storeDir,
      "--config.confirmModulesPurge=false",
    ],
  };
};

/** Where pnpm runs, & with which environment. It shares this process’s terminal. */
interface InstallProcessOptions {
  readonly cwd: string;
  readonly env: Readonly<NodeJS.ProcessEnv>;
  readonly stdio: "inherit";
}

const runPnpm = (pnpmArgs: readonly string[], options: InstallProcessOptions): number => {
  const { args, command, shell } = pnpmCommand(pnpmArgs);
  const result = spawnSync(command, args, { ...options, shell });
  if (result.error) {
    console.error(`Could not start pnpm: ${result.error.message}`);
    return 1;
  }
  return result.status ?? 1;
};

const git = (...args: readonly string[]): string => {
  const result = spawnSync("git", args, { encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${result.stderr.trim()}`);
  }
  return result.stdout.trim();
};

const warnAboutAgentConfig = (repoRoot: string): void => {
  // Compare the fetched refs. A missing ref (for example, in a local-only clone) is harmless.
  const result = spawnSync(
    "git",
    [
      "-C",
      repoRoot,
      "diff",
      "--name-only",
      "--no-ext-diff",
      "--no-renames",
      "refs/heads/main",
      "refs/remotes/origin/main",
      "--",
      ".claude/",
      ".codex/",
      "scripts/agent-tool-hook.ts",
      "scripts/claude-session-env.sh",
      "scripts/format-agent-edit.ts",
      "scripts/lib/agent-hook.ts",
    ],
    { encoding: "utf8" },
  );
  const changed = result.status === 0 ? result.stdout.trim() : "";
  if (changed) {
    console.warn(
      "warning: Claude Code or Codex hooks and configuration differ between local main and fetched " +
        `origin/main:\n  ${changed.replaceAll("\n", "\n  ")}\n` +
        "Agent sessions may be using stale configuration. " +
        `Review the primary checkout at ${repoRoot} before starting another session.`,
    );
  }
};

const linkSharedEntries = (repoRoot: string, worktreeDir: string): void => {
  const links = planLinks(repoRoot, worktreeDir, [
    ...SHARED_DIRECTORIES,
    ...readFileSync(join(repoRoot, ".worktreeinclude"), "utf8").split(/\r?\n/u),
  ]);
  for (const plan of links) {
    linkEntry(plan);
  }
};

const setUp = (repoRoot: string, worktreeDir: string): number => {
  // Plan the install first: it refuses a misconfigured Codex store before anything is linked.
  const install = planInstall(process.platform, process.env);
  warnAboutAgentConfig(repoRoot);
  linkSharedEntries(repoRoot, worktreeDir);
  const options: InstallProcessOptions = {
    cwd: worktreeDir,
    env: { ...process.env, ...install.env },
    stdio: "inherit",
  };
  const installed = runPnpm(install.installArgs, options);
  return installed === 0 ? runPnpm(["run", "prepare"], options) : installed;
};

const main = (): number => {
  // A session keeps its hooks until it restarts, so an old hook's flag can still arrive here.
  if (process.argv.length > 2) {
    console.error("error: setup takes no arguments. Usage: node scripts/setup-worktree.ts");
    return 1;
  }
  const worktreeDir = resolve(git("rev-parse", "--show-toplevel"));
  // `git worktree list` lists the main worktree first.
  const repoRoot = resolve(
    (git("worktree", "list", "--porcelain").split("\n")[0] ?? "").replace(/^worktree /u, ""),
  );
  if (worktreeDir === repoRoot) {
    console.error(`error: ${worktreeDir} is the main checkout; run this inside a linked worktree.`);
    return 1;
  }
  return setUp(repoRoot, worktreeDir);
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = main();
  } catch (error) {
    console.error(`error: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}

export { linkEntry, planInstall, planLinks, SHARED_DIRECTORIES };
export type { InstallPlan, LinkPlan };
