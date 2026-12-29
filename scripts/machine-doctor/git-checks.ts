import type { CheckResult, Environment } from "#scripts/machine-doctor/check";
import { check, installHint, missingTool } from "#scripts/machine-doctor/check";

const checkLongPaths = (machine: Environment): CheckResult[] => {
  if (machine.platform !== "win32") {
    return [];
  }
  const longpaths = machine.run("git", ["config", "--global", "--get", "core.longpaths"]);
  return [
    longpaths.stdout.trim() === "true"
      ? check("git-longpaths", "Git long paths", { detail: "core.longpaths is true", status: "ok" })
      : check("git-longpaths", "Git long paths", {
          detail: "core.longpaths is not true",
          fix: "git config --global core.longpaths true",
          status: "wrong",
        }),
  ];
};

const checkRemote = (machine: Environment): CheckResult[] => {
  const remote = machine.run("git", ["-C", machine.root, "remote", "get-url", "origin"]);
  if (!remote.ok) {
    return [];
  }
  // Only the scheme is inspected; the URL is never printed because it can embed a token.
  return [
    remote.stdout.trim().startsWith("https://")
      ? check("git-remote", "HTTPS remote", { detail: "origin uses HTTPS", status: "ok" })
      : check("git-remote", "HTTPS remote", {
          detail: "origin does not use HTTPS (docs/agent-workflow.md, git identity)",
          fix: "git remote set-url origin https://github.com/mrh-is/mistria-fyi.git",
          status: "wrong",
        }),
  ];
};

const checkHooks = (machine: Environment): CheckResult => {
  const hooksPath = machine.run("git", ["-C", machine.root, "config", "--get", "core.hooksPath"]);
  return hooksPath.ok && hooksPath.stdout.trim()
    ? check("git-hooks", "Git hooks", { detail: "core.hooksPath is configured", status: "ok" })
    : check("git-hooks", "Git hooks", {
        detail: "core.hooksPath is unset; configure it once per clone from the main checkout",
        fix: "git config --local core.hooksPath .husky/_",
        status: "manual",
      });
};

/** `tag.gpgsign` turns every `git tag` into a signed annotated tag, which needs a message & a key. */
const checkTagSigning = (machine: Environment, hasKey: boolean): CheckResult[] => {
  const tagSigning = machine.run("git", ["config", "--get", "tag.gpgsign"]);
  if (tagSigning.stdout.trim() !== "true") {
    return [];
  }
  return [
    hasKey
      ? check("git-tag-signing", "Tag signing", {
          detail:
            "tag.gpgsign is on; scripts & tests that run `git tag` need -m or -c tag.gpgsign=false",
          status: "ok",
        })
      : check("git-tag-signing", "Tag signing", {
          detail: "tag.gpgsign is on without user.signingkey, so every `git tag` fails",
          fix: "git config --global --unset tag.gpgsign, or configure a signing key",
          status: "wrong",
        }),
  ];
};

const checkSigning = (machine: Environment): CheckResult[] => {
  const signing = machine.run("git", ["config", "--get", "commit.gpgsign"]);
  const key = machine.run("git", ["config", "--get", "user.signingkey"]);
  return [
    signing.stdout.trim() === "true" && key.ok
      ? check("git-signing", "Commit signing", {
          detail: "commit.gpgsign is on and a key is configured",
          status: "ok",
        })
      : check("git-signing", "Commit signing", {
          detail: "not configured; unsigned commits are acceptable only in cloud sandboxes",
          fix: "Configure a local SSH signing key per docs/agent-workflow.md, git identity (gpg.format = ssh, gpg.ssh.program = ssh-keygen)",
          status: "manual",
        }),
    ...checkTagSigning(machine, key.ok),
  ];
};

const checkGit = (machine: Environment): CheckResult[] => {
  const version = machine.run("git", ["--version"]);
  return version.ok
    ? [
        check("git", "Git", { detail: version.stdout.trim(), status: "ok" }),
        ...checkLongPaths(machine),
        ...checkRemote(machine),
        checkHooks(machine),
        ...checkSigning(machine),
      ]
    : [missingTool("git", "Git", installHint("git", "Git.Git", machine.platform))];
};

const checkGh = (machine: Environment): CheckResult[] => {
  if (!machine.run("gh", ["--version"]).ok) {
    return [missingTool("gh", "GitHub CLI", installHint("gh", "GitHub.cli", machine.platform))];
  }
  // Only the exit code is read; `gh auth status` output is discarded.
  const auth = machine.run("gh", ["auth", "status"]);
  return [
    check("gh", "GitHub CLI", { detail: "installed", status: "ok" }),
    auth.ok
      ? check("gh-auth", "GitHub login", { detail: "authenticated", status: "ok" })
      : check("gh-auth", "GitHub login", {
          detail: "not logged in",
          fix: "Run `gh auth login` (HTTPS) yourself; this script never handles credentials",
          status: "missing",
        }),
  ];
};

export { checkGh, checkGit };
