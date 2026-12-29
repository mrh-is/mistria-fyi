import { execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

const script = readFileSync(new URL("new-worktree.ts", import.meta.url), "utf8");
const temporaryDirectories: string[] = [];

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8" }).trim();
const initializeUpstreamRepository = (upstream: string) => {
  mkdirSync(upstream);
  git(upstream, "init", "--initial-branch=main");
  git(upstream, "config", "user.name", "Worktree test");
  git(upstream, "config", "user.email", "worktree@example.invalid");
  git(upstream, "config", "commit.gpgsign", "false");
  mkdirSync(join(upstream, "scripts/lib"), { recursive: true });
  writeFileSync(join(upstream, "scripts/new-worktree.ts"), script);
};

const writeWorktreeSetupFixtures = (upstream: string, setupExitCode: number) => {
  // `new-worktree.ts` imports the pinned-Node guard first, so the fixture carries it.
  for (const file of [
    ".node-version",
    "scripts/lib/pinned-node.ts",
    "scripts/lib/require-pinned-node.ts",
  ]) {
    copyFileSync(file, join(upstream, file));
  }
  writeFileSync(
    join(upstream, "package.json"),
    JSON.stringify({ imports: { "#scripts/*": "./scripts/*.ts" }, type: "module" }),
  );
  writeFileSync(
    join(upstream, "scripts/setup-worktree.ts"),
    `process.exitCode = ${String(setupExitCode)};\n`,
  );
  writeFileSync(join(upstream, ".gitignore"), ".worktrees/\n");
};

const fixture = (setupExitCode = 0) => {
  const directory = mkdtempSync(join(tmpdir(), "mistria-worktree-"));
  temporaryDirectories.push(directory);
  const upstream = join(directory, "upstream");
  const checkout = join(directory, "checkout");
  initializeUpstreamRepository(upstream);
  writeWorktreeSetupFixtures(upstream, setupExitCode);
  git(upstream, "add", ".");
  git(upstream, "commit", "-m", "Initial fixture");
  execFileSync("git", ["clone", upstream, checkout], { stdio: "pipe" });
  return { checkout, upstream };
};

const advance = (upstream: string) => {
  writeFileSync(join(upstream, "new-file"), "New upstream commit\n");
  git(upstream, "add", ".");
  git(upstream, "commit", "-m", "Advance upstream");
  return git(upstream, "rev-parse", "HEAD");
};

const create = (checkout: string, ...args: string[]) =>
  spawnSync(process.execPath, ["scripts/new-worktree.ts", ...args], {
    cwd: checkout,
    encoding: "utf8",
  });

describe("new-worktree starting branch", () => {
  afterEach(() => {
    for (const directory of temporaryDirectories.splice(0)) {
      rmSync(directory, { force: true, recursive: true });
    }
  });

  it("fetches new main commits without changing the shared checkout or its local edits", () => {
    const { checkout, upstream } = fixture();
    const oldHead = git(checkout, "rev-parse", "HEAD");
    writeFileSync(join(checkout, ".gitignore"), ".worktrees/\nlocal-edit\n");
    const latest = advance(upstream);
    const result = create(checkout, "123-test");

    expect([result.status, result.stderr]).toStrictEqual([0, expect.any(String)]);
    expect(git(join(checkout, ".worktrees/123-test"), "rev-parse", "HEAD")).toBe(latest);
    expect(git(checkout, "rev-parse", "HEAD")).toBe(oldHead);
    expect(readFileSync(join(checkout, ".gitignore"), "utf8")).toContain("local-edit");
    // Git for Windows must be able to read the recorded gitdir (#353).
    expect(git(checkout, "worktree", "list", "--porcelain")).not.toContain("prunable");
  });

  it("refreshes an explicit starting branch even with a main-only fetch configuration", () => {
    const { checkout, upstream } = fixture();
    git(upstream, "switch", "-c", "release/test");
    const latest = advance(upstream);
    git(checkout, "config", "remote.origin.fetch", "+refs/heads/main:refs/remotes/origin/main");
    const result = create(checkout, "124-test", "release/test");

    expect([result.status, result.stderr]).toStrictEqual([0, expect.any(String)]);
    expect(git(join(checkout, ".worktrees/124-test"), "rev-parse", "HEAD")).toBe(latest);
  });

  it("fails before creating a branch when the starting branch cannot be fetched", () => {
    const { checkout } = fixture();

    expect(create(checkout, "125-test", "missing").status).not.toBe(0);
    expect(git(checkout, "branch", "--list", "125-test")).toBe("");
    expect(git(checkout, "worktree", "list", "--porcelain")).not.toContain("125-test");
  });

  it("removes the worktree & branch when setup fails", () => {
    const { checkout } = fixture(3);
    const result = create(checkout, "126-test");

    expect(result.status).toBe(3);
    expect(existsSync(join(checkout, ".worktrees/126-test"))).toBe(false);
    expect(git(checkout, "branch", "--list", "126-test")).toBe("");
  });
});
