import { spawnSync } from "node:child_process";
import type { SpawnSyncOptionsWithStringEncoding, SpawnSyncReturns } from "node:child_process";
import {
  accessSync,
  constants,
  existsSync,
  readFileSync,
  readdirSync,
  realpathSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { CURRENT_GAME_VERSION } from "#game-version";
import { hasText } from "#lib/utils/has-text.ts";
import { arrayOf, object, optional, parseJson, string } from "#scripts/lib/check-json";
import { R2_UPLOAD_REFERENCES } from "#scripts/lib/op-agent";
import { isInside } from "#scripts/lib/paths";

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

type CheckStatus = "manual" | "missing" | "ok" | "wrong";

interface CheckResult {
  detail: string;
  /** Exact command or step that resolves a missing or wrong result. */
  fix?: string;
  id: string;
  label: string;
  status: CheckStatus;
}

interface CommandOutput {
  errorCode?: string;
  ok: boolean;
  stdout: string;
}

/** Everything the checks read from the machine, injectable so tests need no real tools. */
interface Environment {
  env: NodeJS.ProcessEnv;
  exists: (path: string) => boolean;
  home: string;
  list: (path: string) => string[];
  nodeVersion: string;
  platform: NodeJS.Platform;
  read: (path: string) => string | undefined;
  realpath: (path: string) => string | undefined;
  root: string;
  run: (command: string, args: string[]) => CommandOutput;
  writable: (path: string) => boolean;
}

type Version = [number, number, number];

const parseVersion = (text: string): undefined | Version => {
  const groups = /(?<major>\d+)\.(?<minor>\d+)\.(?<patch>\d+)/u.exec(text)?.groups;
  return groups ? [Number(groups.major), Number(groups.minor), Number(groups.patch)] : undefined;
};

interface CheckDetails {
  detail: string;
  fix?: string;
  status: CheckStatus;
}

const check = (id: string, label: string, { status, detail, fix }: CheckDetails): CheckResult => ({
  detail,
  fix,
  id,
  label,
  status,
});

const missingTool = (id: string, label: string, fix: string): CheckResult =>
  check(id, label, { detail: "not found on PATH", fix, status: "missing" });

const installHint = (brew: string, winget: string, platform: NodeJS.Platform): string => {
  if (platform === "win32") {
    return `winget install ${winget}`;
  }
  return platform === "darwin"
    ? `brew install ${brew}`
    : `Install ${brew} with your package manager`;
};

const compareVersions = (left: [number, number, number], right: [number, number, number]): number =>
  left[0] - right[0] || left[1] - right[1] || left[2] - right[2];

interface Manifest {
  engines?: { node?: string };
}

const engines = object<NonNullable<Manifest["engines"]>>({ node: optional(string) });

const packageManifest = object<Manifest>({
  engines: optional(engines),
});

interface BrowserList {
  browsers: { name: string; revision: string }[];
}

const browserList = object<BrowserList>({
  browsers: arrayOf(object<BrowserList["browsers"][number]>({ name: string, revision: string })),
});

const readEnginesNode = (manifest: string | undefined): string | undefined => {
  try {
    return parseJson(manifest ?? "{}", "package.json", packageManifest).engines?.node;
  } catch {
    return undefined;
  }
};

/** Homebrew's versioned formulae are keg-only, so each install also links the binary. */
const brewVersioned = (formula: string): string =>
  `brew install ${formula} && brew link --force ${formula}`;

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

const playwrightCacheDirectory = (machine: Environment): string => {
  const override = machine.env.PLAYWRIGHT_BROWSERS_PATH;
  if (hasText(override) && override !== "0") {
    return override;
  }
  if (machine.platform === "win32") {
    return join(
      machine.env.LOCALAPPDATA ?? join(machine.home, "AppData", "Local"),
      "ms-playwright",
    );
  }
  return machine.platform === "darwin"
    ? join(machine.home, "Library", "Caches", "ms-playwright")
    : join(machine.home, ".cache", "ms-playwright");
};

// The suites run Desktop Chrome only; headless runs launch the separate headless shell.
const PLAYWRIGHT_BROWSERS = ["chromium", "chromium-headless-shell"];

/**
 * The folder of the playwright-core that `@playwright/test` runs, or undefined before
 * `pnpm install`. pnpm links each package's dependencies beside its real folder, so the chain from
 * `@playwright/test` through `playwright` reaches it.
 */
const playwrightCoreFolder = (machine: Environment): string | undefined => {
  const test = machine.realpath(join(machine.root, "node_modules", "@playwright/test"));
  const modules = test === undefined ? undefined : dirname(dirname(test));
  const playwright =
    modules === undefined ? undefined : machine.realpath(join(modules, "playwright"));
  return playwright === undefined
    ? undefined
    : machine.realpath(join(dirname(playwright), "playwright-core"));
};

/** The browser revisions the installed playwright-core expects, from its browsers.json. */
const playwrightRevisions = (machine: Environment): Map<string, string> | undefined => {
  const folder = playwrightCoreFolder(machine);
  if (folder === undefined) {
    return undefined;
  }
  try {
    const text = machine.read(join(folder, "browsers.json"));
    const { browsers } = parseJson(text ?? "", "browsers.json", browserList);
    return new Map(browsers.map(({ name, revision }) => [name, revision]));
  } catch {
    return undefined;
  }
};

const checkPlaywright = (machine: Environment): CheckResult => {
  const directory = playwrightCacheDirectory(machine);
  const revisions = playwrightRevisions(machine);
  // Cache folders join an underscored name & revision, such as chromium_headless_shell-1243.
  const folders = PLAYWRIGHT_BROWSERS.map(
    (browser) => `${browser.replaceAll("-", "_")}-${revisions?.get(browser) ?? "*"}`,
  );
  const installed = machine.list(directory);
  const absent = folders.filter((folder) =>
    folder.endsWith("-*")
      ? !installed.some((entry) => entry.startsWith(folder.slice(0, -1)))
      : !installed.includes(folder),
  );
  const unchecked = revisions === undefined ? "; revisions unchecked until pnpm install" : "";
  return absent.length === 0
    ? check("playwright", "Playwright browsers", {
        detail: `${folders.join(", ")} in ${directory}${unchecked}`,
        status: "ok",
      })
    : check("playwright", "Playwright browsers", {
        detail: `${absent.join(", ")} not found in ${directory}`,
        fix: "pnpm exec playwright install chromium",
        status: "missing",
      });
};

const checkGameAssets = (machine: Environment): CheckResult => {
  const input = join(machine.root, "pipeline", "input");
  const versions = machine
    .list(input)
    .filter(
      (entry) =>
        /^v\d+\.\d+\.\d+$/u.test(entry) && machine.exists(join(input, entry, "assets", "fiddle")),
    )
    .toSorted((left, right) => left.localeCompare(right, "en", { numeric: true }));
  const wanted = `v${CURRENT_GAME_VERSION}`;
  const location = `pipeline/input/${wanted}/assets/fiddle`;
  const available = versions.length > 0 ? versions.join(", ") : "none";
  return versions.includes(wanted)
    ? check("game-assets", "Game assets", {
        detail: `${location} present; available releases: ${available}`,
        status: "ok",
      })
    : check("game-assets", "Game assets", {
        detail: `${location} is absent; available releases: ${available}`,
        fix: "Link pipeline/input to the local folder containing vX.Y.Z/assets; see “Local game files” in docs/game-version-update-protocol.md",
        status: "missing",
      });
};

/** What's wrong with the configured store folder, before asking pnpm, or `undefined`. */
const storeFolderProblem = (
  machine: Environment,
  configured: string | undefined,
): string | undefined => {
  if (!hasText(configured)) {
    // Version 11 of pnpm reads only pnpm_config_* variables, so the npm_config_* spelling is silently
    // ignored.
    return hasText(machine.env.npm_config_store_dir)
      ? "only the legacy npm_config_store_dir is set, which pnpm 11 ignores"
      : "pnpm_config_store_dir is unset; pnpm may create a repo-local .pnpm-store";
  }
  if (!isAbsolute(configured) || isInside(configured, machine.root)) {
    return `${configured} is not outside the repo`;
  }
  const database = join(configured, "v11", "index.db");
  const unwritable = [configured, ...(machine.exists(database) ? [database] : [])].find(
    (path) => !machine.writable(path),
  );
  return hasText(unwritable) ? `${unwritable} is not writable from this shell` : undefined;
};

/** The store pnpm resolves, & what's wrong with it, if anything. */
const resolvedStore = (
  machine: Environment,
  configured: string,
): { problem?: string; store: string } => {
  const effective = machine.run("pnpm", ["--dir", machine.root, "config", "get", "store-dir"]);
  const store = effective.stdout.trim();
  if (!effective.ok) {
    const [reason] = store.split("\n");
    return { problem: `pnpm could not report its store${reason ? `: ${reason}` : ""}`, store };
  }
  return resolve(store) === resolve(configured)
    ? { store }
    : { problem: `pnpm uses ${store}, not ${configured}`, store };
};

const checkPnpmStore = (machine: Environment): CheckResult | undefined => {
  if (!hasText(machine.env.CODEX_THREAD_ID) && !hasText(machine.env.CODEX_SANDBOX)) {
    return undefined;
  }
  const configured = machine.env.pnpm_config_store_dir;
  const folderProblem = storeFolderProblem(machine, configured);
  const { problem, store } =
    folderProblem === undefined
      ? resolvedStore(machine, configured ?? "")
      : { problem: folderProblem, store: "" };
  return problem === undefined
    ? check("pnpm-store", "pnpm store outside the repo", { detail: store, status: "ok" })
    : check("pnpm-store", "pnpm store outside the repo", {
        detail: problem,
        fix: "Set shell_environment_policy.set.pnpm_config_store_dir and sandbox_workspace_write.writable_roots in user-level ~/.codex/config.toml; see docs/machine-setup.md, Codex shells",
        status: "wrong",
      });
};

/** Checks that op-agent is available for local secret resolution. */
const checkOpAgent = (machine: Environment): CheckResult => {
  const result = machine.run("op-agent", ["--version"]);
  return result.ok
    ? check("op-agent", "1Password agent", { detail: "op-agent is available", status: "ok" })
    : check("op-agent", "1Password agent", {
        detail: "op-agent is not available",
        fix: "Install the dotfiles 1Password wrapper (docs/machine-setup.md)",
        status: "missing",
      });
};

/**
 * The R2 API token that `sprites:upload` & `fonts:upload` hand to Wrangler. Shell values take
 * precedence; otherwise the scripts read the 1Password references. The doctor checks presence
 * only, never prints or validates secret values.
 */
const checkR2Token = (machine: Environment): CheckResult => {
  const missing = Object.entries(R2_UPLOAD_REFERENCES).filter(
    ([name]) => !hasText(machine.env[name]),
  );
  if (missing.length === 0) {
    return check("r2-token", "R2 upload token", {
      detail: "R2_UPLOAD_TOKEN & CLOUDFLARE_ACCOUNT_ID are set",
      status: "ok",
    });
  }
  const unresolved = missing
    .filter(([, reference]) => !machine.run("op-agent", ["read", reference]).ok)
    .map(([name]) => name);
  if (unresolved.length > 0) {
    return check("r2-token", "R2 upload token", {
      detail: `${unresolved.join(" & ")} ${unresolved.length === 1 ? "is" : "are"} not set`,
      fix: "Install op-agent & add both values to “Mistria R2 upload token” (docs/machine-setup.md)",
      status: "manual",
    });
  }
  return check("r2-token", "R2 upload token", {
    detail: "R2_UPLOAD_TOKEN & CLOUDFLARE_ACCOUNT_ID are set",
    status: "ok",
  });
};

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
  results: CheckResult[];
  section: Section;
  /** True for a section left out by --for; its (empty) results never affect the exit status. */
  skipped: boolean;
}

const usageError = (problem: string): Error =>
  new Error(
    `${problem}\nusage: node scripts/machine-doctor.ts [--for <section>[,<section>...]]; sections: ${SECTION_NAMES.join(", ")}`,
  );

/** The value of `--for a,b` or `--for=a,b`, when it's the only argument. */
const forValue = ([flag = "", ...rest]: string[]): string | undefined => {
  if (flag.startsWith("--for=")) {
    return rest.length === 0 ? flag.slice("--for=".length) : undefined;
  }
  return flag === "--for" && rest.length === 1 ? rest[0] : undefined;
};

/**
 * Reads `--for a,b` or `--for=a,b` from the arguments after the script path. Core is always
 * included; no flag selects every section. Throws on unknown sections or arguments.
 */
const parseSections = (args: string[]): Section[] => {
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
const exitCode = (reports: SectionReport[]): number =>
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

const formatVerdict = (results: CheckResult[]): string => {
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

const formatReport = (reports: SectionReport[]): string => {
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

type ProcessRunner = (
  command: string,
  args: string[] | undefined,
  options: SpawnSyncOptionsWithStringEncoding,
) => SpawnSyncReturns<string>;

/** The function's result, or `fallback` when it throws. */
const attempt = <Value, Fallback>(read: () => Value, fallback: Fallback): Fallback | Value => {
  try {
    return read();
  } catch {
    return fallback;
  }
};

const PROBE_OPTIONS: SpawnSyncOptionsWithStringEncoding = {
  encoding: "utf8",
  stdio: ["ignore", "pipe", "pipe"],
  timeout: 20_000,
};

const toCommandOutput = ({
  error,
  status,
  stderr,
  stdout,
}: SpawnSyncReturns<string>): CommandOutput => ({
  errorCode: error && "code" in error && typeof error.code === "string" ? error.code : undefined,
  ok: status === 0,
  // Both streams are null when the command can't start, which `join` turns into "".
  stdout: [stdout, stderr].join(""),
});

/**
 * Node spawns Windows .cmd shims such as pnpm.cmd only through a shell. The shell gets one string,
 * since Node deprecates (DEP0190) shell with an args array; pnpm's arguments are fixed literals, so
 * joining them is safe.
 */
const runWindowsPnpm = (runProcess: ProcessRunner, args: string[]): CommandOutput => {
  // `cmd.exe` starts successfully even when pnpm is absent. Check PATH before invoking the
  // shim so a shell-level failure cannot disguise a missing pnpm installation.
  const located = runProcess("where.exe", ["pnpm"], PROBE_OPTIONS);
  return located.status === 1
    ? { errorCode: "ENOENT", ok: false, stdout: "" }
    : toCommandOutput(
        runProcess(["pnpm", ...args].join(" "), undefined, { ...PROBE_OPTIONS, shell: true }),
      );
};

const realEnvironment = (
  root: string,
  platform: NodeJS.Platform = process.platform,
  runProcess: ProcessRunner = (command, args, options) =>
    args ? spawnSync(command, args, options) : spawnSync(command, options),
): Environment => ({
  env: process.env,
  exists: existsSync,
  home: homedir(),
  list: (path) => attempt(() => readdirSync(path), []),
  nodeVersion: process.versions.node,
  platform,
  read: (path) => attempt(() => readFileSync(path, "utf8"), undefined),
  realpath: (path) => attempt(() => realpathSync(path), undefined),
  root,
  // Every probe but Windows pnpm is a real executable, so it runs without a shell and keeps paths
  // with spaces (machine.root) intact.
  run: (command, args) =>
    platform === "win32" && command === "pnpm"
      ? runWindowsPnpm(runProcess, args)
      : toCommandOutput(runProcess(command, args, PROBE_OPTIONS)),
  writable: (path) =>
    attempt(() => {
      accessSync(path, constants.W_OK);
      return true;
    }, false),
});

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

export {
  checkDependencies,
  checkGameAssets,
  checkGh,
  checkGit,
  checkNode,
  checkOpAgent,
  checkPlaywright,
  checkPnpm,
  checkPnpmStore,
  checkR2Token,
  checkShellcheck,
  exitCode,
  formatReport,
  parseSections,
  parseVersion,
  playwrightCacheDirectory,
  playwrightRevisions,
  realEnvironment,
  runChecks,
  SECTION_NAMES,
  SECTIONS,
};
export type {
  CheckResult,
  CheckStatus,
  CommandOutput,
  Environment,
  ProcessRunner,
  Section,
  SectionReport,
};
