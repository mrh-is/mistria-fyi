import { join } from "node:path";

import { hasText } from "#lib/utils/has-text.ts";
import { object, optional, parseJson, string } from "#scripts/lib/check-json";
import type {
  CheckResult,
  CommandOutput,
  Environment,
  Version,
} from "#scripts/machine-doctor/check";
import {
  brewVersioned,
  check,
  compareVersions,
  installHint,
  missingTool,
  parseVersion,
} from "#scripts/machine-doctor/check";

interface Manifest {
  readonly engines?: { readonly node?: string };
}

const engines = object<NonNullable<Manifest["engines"]>>({ node: optional(string) });

const packageManifest = object<Manifest>({
  engines: optional(engines),
});

const readEnginesNode = (manifest: string | undefined): string | undefined => {
  try {
    return parseJson(manifest ?? "{}", "package.json", packageManifest).engines?.node;
  } catch {
    return undefined;
  }
};

/** The `engines.node` bounds, or `undefined` when they aren't a `>=` & `<` pair. */
const engineBounds = (range: string | undefined): { max: Version; min: Version } | undefined => {
  const bounds = /^>=\s*(?<min>\d+\.\d+\.\d+)\s+<\s*(?<max>\d+\.\d+\.\d+)$/u.exec(
    range?.trim() ?? "",
  );
  const min = bounds ? parseVersion(bounds[1]) : undefined;
  const max = bounds ? parseVersion(bounds[2]) : undefined;
  return min && max ? { max, min } : undefined;
};

const nodeInstallHint = (platform: NodeJS.Platform, pinned: string | undefined): string => {
  // The unversioned Homebrew & winget packages track Node's newest major, which can leave engines.
  const major = hasText(pinned) ? parseVersion(pinned)?.[0] : undefined;
  const installers: Partial<Record<NodeJS.Platform, string>> = {
    darwin: `${brewVersioned(`node@${major ?? "<major>"}`)} (brew unlink node first if Homebrew's newer node is linked)`,
    win32: "winget install OpenJS.NodeJS.LTS",
  };
  return installers[platform] ?? "use your package manager";
};

/**
 * The shell's Node only has to satisfy package.json's `engines`: `devEngines.runtime` makes every
 * `pnpm run` & `pnpm exec` use `.node-version`'s release, and this script & Claude's hooks, which
 * run on bare `node`, skip the pinned-Node guard. Contributors need no version manager.
 */
const checkNode = (machine: Environment): CheckResult => {
  const pinned = machine.read(join(machine.root, ".node-version"))?.trim();
  const range = readEnginesNode(machine.read(join(machine.root, "package.json")));
  const bounds = engineBounds(range);
  if (!bounds) {
    return check("node", "Node.js", {
      detail: `package.json engines.node is ${hasText(range) ? `"${range}"` : "missing"}, not ">=X.Y.Z <X.Y.Z"`,
      fix: "Declare engines.node in package.json as a >= & < pair",
      status: "wrong",
    });
  }
  const have = parseVersion(machine.nodeVersion);
  if (!have || compareVersions(have, bounds.min) < 0 || compareVersions(have, bounds.max) >= 0) {
    const fix = `Install a Node release within package.json engines (${range}): ${nodeInstallHint(machine.platform, pinned)}; pnpm supplies ${pinned ?? "the pinned release"} for scripts, so no version manager is needed`;
    return check("node", "Node.js", {
      detail: `found ${machine.nodeVersion}, outside ${range}`,
      fix,
      status: "wrong",
    });
  }
  return check("node", "Node.js", {
    detail: `${have.join(".")}; pnpm runs scripts on ${pinned ?? "the pinned release"}`,
    status: "ok",
  });
};

/** The result when `pnpm --version` fails. A missing pnpm is one cause of several. */
const pnpmFailure = (machine: Environment, result: CommandOutput, install: string): CheckResult => {
  if (result.errorCode === "ENOENT") {
    return missingTool(
      "pnpm",
      "pnpm",
      machine.platform === "win32"
        ? `${install}; on Windows PowerShell, run pnpm.cmd if the execution policy blocks pnpm.ps1`
        : install,
    );
  }
  return check("pnpm", "pnpm", {
    detail:
      result.errorCode === "ETIMEDOUT"
        ? "pnpm --version timed out after 20 seconds"
        : result.stdout.trim().split(/\r?\n/u)[0] || "pnpm --version failed",
    status: "wrong",
  });
};

const checkPnpm = (machine: Environment): CheckResult => {
  const manifest = machine.read(join(machine.root, "package.json"));
  const pinned = /"packageManager":\s*"pnpm@(?<version>[^"]+)"/u.exec(manifest ?? "")?.[1];
  const major = hasText(pinned) ? parseVersion(pinned)?.[0] : undefined;
  // Homebrew's unversioned pnpm formula tracks pnpm's newest major, so name the pinned one.
  const brew = brewVersioned(`pnpm@${major ?? "<major>"}`);
  const isMac = machine.platform === "darwin";
  const result = machine.run("pnpm", ["--version"]);
  if (!result.ok) {
    const other = `Install ${major === undefined ? "pnpm" : `pnpm ${major}`}; docs/machine-setup.md lists installers`;
    return pnpmFailure(machine, result, isMac ? brew : other);
  }
  return major === undefined || major === parseVersion(result.stdout)?.[0]
    ? check("pnpm", "pnpm", { detail: result.stdout.trim(), status: "ok" })
    : check("pnpm", "pnpm", {
        detail: `found ${result.stdout.trim()}, package.json pins ${pinned}; the launcher major should match`,
        fix: isMac
          ? `pnpm self-update ${major}; for Homebrew's pnpm, brew uninstall pnpm && ${brew}`
          : `pnpm self-update ${major}`,
        status: "wrong",
      });
};

const checkShellcheck = (machine: Environment): CheckResult =>
  machine.run("shellcheck", ["--version"]).ok
    ? check("shellcheck", "ShellCheck", { detail: "installed", status: "ok" })
    : missingTool(
        "shellcheck",
        "ShellCheck",
        installHint("shellcheck", "koalaman.shellcheck", machine.platform),
      );

const checkDependencies = (machine: Environment): CheckResult =>
  machine.exists(join(machine.root, "node_modules"))
    ? check("dependencies", "Installed dependencies", {
        detail: "node_modules present",
        status: "ok",
      })
    : check("dependencies", "Installed dependencies", {
        detail: "node_modules is absent",
        fix: "pnpm install --frozen-lockfile",
        status: "missing",
      });

export { checkDependencies, checkNode, checkPnpm, checkShellcheck };
