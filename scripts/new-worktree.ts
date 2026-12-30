// Creates and sets up an isolated agent worktree per AGENTS.md, Worktrees.
// Usage: pnpm run worktree:new <slug> [starting-branch]
//
// A Node script so Git for Windows records a Windows-readable gitdir: from `cmd.exe`, `bash` can
// resolve to WSL, whose Git writes `/mnt/c/...` paths that Git for Windows reports as prunable.
import "#scripts/lib/require-pinned-node";
import { spawnSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const USAGE = "Usage: pnpm run worktree:new <slug> [starting-branch]";
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

const git = (args: readonly string[], inherit = false): number => {
  const result = spawnSync("git", args, { stdio: inherit ? "inherit" : "ignore" });
  return result.status ?? 1;
};

const gitOutput = (args: readonly string[]): string =>
  spawnSync("git", args, { encoding: "utf8" }).stdout.trim();

/** What's wrong with the arguments, or `undefined` when they're usable. */
const argumentError = (args: readonly string[]): string | undefined => {
  const [slug = "", startingBranch = "main"] = args;
  if (args.length === 0 || args.length > 2) {
    return USAGE;
  }
  if (git(["check-ref-format", `refs/heads/${startingBranch}`]) !== 0) {
    return `error: invalid starting branch: ${startingBranch}`;
  }
  return SLUG.test(slug)
    ? undefined
    : `error: slug "${slug}" must use lowercase letters, digits, and hyphens.`;
};

interface Worktree {
  readonly repoRoot: string;
  readonly slug: string;
  readonly worktreeDir: string;
}

/** Why the clone can't take this worktree, or `undefined` when it can. */
const conflictError = ({ repoRoot, slug, worktreeDir }: Worktree): string | undefined => {
  if (git(["-C", repoRoot, "check-ignore", "-q", ".worktrees/placeholder"]) !== 0) {
    return "error: .worktrees/ is not gitignored; refusing to create a worktree.";
  }
  if (git(["-C", repoRoot, "show-ref", "--verify", "--quiet", `refs/heads/${slug}`]) === 0) {
    return `error: branch ${slug} already exists.`;
  }
  return existsSync(worktreeDir) ? `error: ${worktreeDir} already exists.` : undefined;
};

/** Creates the branch & worktree from the freshly fetched starting branch. Returns Git's status. */
const addWorktree = ({ repoRoot, slug, worktreeDir }: Worktree, startingBranch: string): number => {
  // Refresh the starting branch before branching, without switching or modifying the main
  // checkout. An explicit refspec also refreshes the remote-tracking ref in narrow-fetch clones.
  const refspec = `refs/heads/${startingBranch}:refs/remotes/origin/${startingBranch}`;
  const fetched = git(["-C", repoRoot, "fetch", "origin", refspec], true);
  if (fetched !== 0) {
    return fetched;
  }
  const branch = ["-b", slug, "--no-track", `origin/${startingBranch}`];
  return git(["-C", repoRoot, "worktree", "add", worktreeDir, ...branch], true);
};

/** Removes a half-built worktree & its branch. */
const removeWorktree = ({ repoRoot, slug, worktreeDir }: Worktree): void => {
  console.error(`error: setup failed; removing ${worktreeDir} and branch ${slug}.`);
  git(["-C", repoRoot, "worktree", "remove", "--force", worktreeDir]);
  // Git for Windows leaves junctions (and their parent directories) behind, and can stop on
  // `node_modules` paths past MAX_PATH. `rmSync` unlinks a junction without following it, so the
  // main checkout's shared inputs survive; prune then drops a registration Git couldn't remove.
  rmSync(worktreeDir, { force: true, recursive: true });
  git(["-C", repoRoot, "worktree", "prune"]);
  git(["-C", repoRoot, "branch", "-D", slug]);
};

/** Runs the new worktree's own copy of the setup script, as it would be run by hand. */
const setUpWorktree = (worktree: Worktree): number => {
  const { slug, worktreeDir } = worktree;
  const setup = spawnSync(process.execPath, [join(worktreeDir, "scripts", "setup-worktree.ts")], {
    cwd: worktreeDir,
    stdio: "inherit",
  });
  if (setup.status !== 0) {
    removeWorktree(worktree);
    return setup.status ?? 1;
  }
  console.log(`\nWorktree ready: ${worktreeDir} (branch ${slug})`);
  console.log(`cd ${worktreeDir}`);
  return 0;
};

const createWorktree = (slug: string, startingBranch: string): number => {
  // Always resolve to the main checkout, even when invoked from inside another worktree.
  // `git worktree list` lists the main worktree first.
  const [mainWorktree = ""] = gitOutput(["worktree", "list", "--porcelain"]).split("\n");
  const repoRoot = resolve(mainWorktree.replace(/^worktree /u, ""));
  const worktree = { repoRoot, slug, worktreeDir: join(repoRoot, ".worktrees", slug) };
  const problem = conflictError(worktree);
  if (problem !== undefined) {
    console.error(problem);
    return 1;
  }
  const added = addWorktree(worktree, startingBranch);
  return added === 0 ? setUpWorktree(worktree) : added;
};

const main = (args: readonly string[]): number => {
  const problem = argumentError(args);
  if (problem !== undefined) {
    console.error(problem);
    return 1;
  }
  const [slug = "", startingBranch = "main"] = args;
  return createWorktree(slug, startingBranch);
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
