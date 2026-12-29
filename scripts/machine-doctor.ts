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

const parseVersion = (text: string): [number, number, number] | undefined => {
  const groups = /(?<major>\d+)\.(?<minor>\d+)\.(?<patch>\d+)/u.exec(text)?.groups;
  return groups ? [Number(groups.major), Number(groups.minor), Number(groups.patch)] : undefined;
};

const check = (
  id: string,
  label: string,
  status: CheckStatus,
  detail: string,
  fix?: string,
): CheckResult => ({ detail, fix, id, label, status });

const missingTool = (id: string, label: string, fix: string): CheckResult =>
  check(id, label, "missing", "not found on PATH", fix);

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

const packageManifest = object<Manifest>({
  engines: optional(object<NonNullable<Manifest["engines"]>>({ node: optional(string) })),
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

/**
 * The shell's Node only has to satisfy package.json's `engines`: `devEngines.runtime` makes every
 * `pnpm run` & `pnpm exec` use `.node-version`'s release, and this script & Claude's hooks, which
 * run on bare `node`, skip the pinned-Node guard. Contributors need no version manager.
 */
const checkNode = (machine: Environment): CheckResult => {
  const pinned = machine.read(join(machine.root, ".node-version"))?.trim();
  const manifest = machine.read(join(machine.root, "package.json"));
  const range = readEnginesNode(manifest);
  const bounds = /^>=\s*(?<min>\d+\.\d+\.\d+)\s+<\s*(?<max>\d+\.\d+\.\d+)$/u.exec(
    range?.trim() ?? "",
  );
  const min = bounds ? parseVersion(bounds[1]) : undefined;
  const max = bounds ? parseVersion(bounds[2]) : undefined;
  if (!min || !max) {
    return check(
      "node",
      "Node.js",
      "wrong",
      `package.json engines.node is ${hasText(range) ? `"${range}"` : "missing"}, not ">=X.Y.Z <X.Y.Z"`,
      "Declare engines.node in package.json as a >= & < pair",
    );
  }
  // The unversioned Homebrew & winget packages track Node's newest major, which can leave engines.
  const major = hasText(pinned) ? parseVersion(pinned)?.[0] : undefined;
  const installers: Partial<Record<NodeJS.Platform, string>> = {
    darwin: `${brewVersioned(`node@${major ?? "<major>"}`)} (brew unlink node first if Homebrew's newer node is linked)`,
    win32: "winget install OpenJS.NodeJS.LTS",
  };
  const fix = `Install a Node release within package.json engines (${range}): ${installers[machine.platform] ?? "use your package manager"}; pnpm supplies ${pinned ?? "the pinned release"} for scripts, so no version manager is needed`;
  const have = parseVersion(machine.nodeVersion);
  if (!have || compareVersions(have, min) < 0 || compareVersions(have, max) >= 0) {
    return check("node", "Node.js", "wrong", `found ${machine.nodeVersion}, outside ${range}`, fix);
  }
  return check(
    "node",
    "Node.js",
    "ok",
    `${have.join(".")}; pnpm runs scripts on ${pinned ?? "the pinned release"}`,
  );
};

const checkPnpm = (machine: Environment): CheckResult => {
  const manifest = machine.read(join(machine.root, "package.json"));
  const pinned = /"packageManager":\s*"pnpm@(?<version>[^"]+)"/u.exec(manifest ?? "")?.[1];
  const major = hasText(pinned) ? parseVersion(pinned)?.[0] : undefined;
  // Homebrew's unversioned pnpm formula tracks pnpm's newest major, so name the pinned one.
  const version = major === undefined ? "pnpm" : `pnpm ${major}`;
  const brew = brewVersioned(`pnpm@${major ?? "<major>"}`);
  const install =
    machine.platform === "darwin"
      ? brew
      : `Install ${version}; docs/machine-setup.md lists installers`;
  const result = machine.run("pnpm", ["--version"]);
  if (!result.ok) {
    if (result.errorCode !== "ENOENT") {
      return check(
        "pnpm",
        "pnpm",
        "wrong",
        result.errorCode === "ETIMEDOUT"
          ? "pnpm --version timed out after 20 seconds"
          : result.stdout.trim().split(/\r?\n/u)[0] || "pnpm --version failed",
      );
    }
    return missingTool(
      "pnpm",
      "pnpm",
      machine.platform === "win32"
        ? `${install}; on Windows PowerShell, run pnpm.cmd if the execution policy blocks pnpm.ps1`
        : install,
    );
  }
  const have = result.stdout.trim();
  if (major !== undefined && major !== parseVersion(have)?.[0]) {
    return check(
      "pnpm",
      "pnpm",
      "wrong",
      `found ${have}, package.json pins ${pinned}; the launcher major should match`,
      machine.platform === "darwin"
        ? `pnpm self-update ${major}; for Homebrew's pnpm, brew uninstall pnpm && ${brew}`
        : `pnpm self-update ${major}`,
    );
  }
  return check("pnpm", "pnpm", "ok", have);
};

const checkShellcheck = (machine: Environment): CheckResult =>
  machine.run("shellcheck", ["--version"]).ok
    ? check("shellcheck", "ShellCheck", "ok", "installed")
    : missingTool(
        "shellcheck",
        "ShellCheck",
        installHint("shellcheck", "koalaman.shellcheck", machine.platform),
      );

const checkGit = (machine: Environment): CheckResult[] => {
  const version = machine.run("git", ["--version"]);
  if (!version.ok) {
    return [missingTool("git", "Git", installHint("git", "Git.Git", machine.platform))];
  }
  const results = [check("git", "Git", "ok", version.stdout.trim())];
  if (machine.platform === "win32") {
    const longpaths = machine.run("git", ["config", "--global", "--get", "core.longpaths"]);
    results.push(
      longpaths.stdout.trim() === "true"
        ? check("git-longpaths", "Git long paths", "ok", "core.longpaths is true")
        : check(
            "git-longpaths",
            "Git long paths",
            "wrong",
            "core.longpaths is not true",
            "git config --global core.longpaths true",
          ),
    );
  }
  const remote = machine.run("git", ["-C", machine.root, "remote", "get-url", "origin"]);
  if (remote.ok) {
    // Only the scheme is inspected; the URL is never printed because it can embed a token.
    results.push(
      remote.stdout.trim().startsWith("https://")
        ? check("git-remote", "HTTPS remote", "ok", "origin uses HTTPS")
        : check(
            "git-remote",
            "HTTPS remote",
            "wrong",
            "origin does not use HTTPS (docs/agent-workflow.md, git identity)",
            "git remote set-url origin https://github.com/mrh-is/mistria-fyi.git",
          ),
    );
  }
  const hooksPath = machine.run("git", ["-C", machine.root, "config", "--get", "core.hooksPath"]);
  results.push(
    hooksPath.ok && hooksPath.stdout.trim()
      ? check("git-hooks", "Git hooks", "ok", "core.hooksPath is configured")
      : check(
          "git-hooks",
          "Git hooks",
          "manual",
          "core.hooksPath is unset; configure it once per clone from the main checkout",
          "git config --local core.hooksPath .husky/_",
        ),
  );
  const signing = machine.run("git", ["config", "--get", "commit.gpgsign"]);
  const key = machine.run("git", ["config", "--get", "user.signingkey"]);
  results.push(
    signing.stdout.trim() === "true" && key.ok
      ? check("git-signing", "Commit signing", "ok", "commit.gpgsign is on and a key is configured")
      : check(
          "git-signing",
          "Commit signing",
          "manual",
          "not configured; unsigned commits are acceptable only in cloud sandboxes",
          "Configure a local SSH signing key per docs/agent-workflow.md, git identity (gpg.format = ssh, gpg.ssh.program = ssh-keygen)",
        ),
  );
  // `tag.gpgsign` turns every `git tag` into a signed annotated tag, which needs a message & a key.
  const tagSigning = machine.run("git", ["config", "--get", "tag.gpgsign"]);
  if (tagSigning.stdout.trim() === "true") {
    results.push(
      key.ok
        ? check(
            "git-tag-signing",
            "Tag signing",
            "ok",
            "tag.gpgsign is on; scripts & tests that run `git tag` need -m or -c tag.gpgsign=false",
          )
        : check(
            "git-tag-signing",
            "Tag signing",
            "wrong",
            "tag.gpgsign is on without user.signingkey, so every `git tag` fails",
            "git config --global --unset tag.gpgsign, or configure a signing key",
          ),
    );
  }
  return results;
};

const checkGh = (machine: Environment): CheckResult[] => {
  if (!machine.run("gh", ["--version"]).ok) {
    return [missingTool("gh", "GitHub CLI", installHint("gh", "GitHub.cli", machine.platform))];
  }
  // Only the exit code is read; `gh auth status` output is discarded.
  const auth = machine.run("gh", ["auth", "status"]);
  return [
    check("gh", "GitHub CLI", "ok", "installed"),
    auth.ok
      ? check("gh-auth", "GitHub login", "ok", "authenticated")
      : check(
          "gh-auth",
          "GitHub login",
          "missing",
          "not logged in",
          "Run `gh auth login` (HTTPS) yourself; this script never handles credentials",
        ),
  ];
};

const checkDependencies = (machine: Environment): CheckResult =>
  machine.exists(join(machine.root, "node_modules"))
    ? check("dependencies", "Installed dependencies", "ok", "node_modules present")
    : check(
        "dependencies",
        "Installed dependencies",
        "missing",
        "node_modules is absent",
        "pnpm install --frozen-lockfile",
      );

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
 * The browser revisions the installed playwright-core expects, from its browsers.json, or undefined
 * before `pnpm install`. pnpm links each package's dependencies beside its real folder, so the
 * chain from `@playwright/test` through `playwright` reaches the playwright-core it runs.
 */
const playwrightRevisions = (machine: Environment): Map<string, string> | undefined => {
  let dependent = "@playwright/test";
  let folder = machine.realpath(join(machine.root, "node_modules", dependent));
  for (const dependency of ["playwright", "playwright-core"]) {
    if (folder === undefined) {
      return undefined;
    }
    const siblings = dependent.startsWith("@") ? dirname(dirname(folder)) : dirname(folder);
    folder = machine.realpath(join(siblings, dependency));
    dependent = dependency;
  }
  if (folder === undefined) {
    return undefined;
  }
  const text = machine.read(join(folder, "browsers.json"));
  try {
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
    ? check(
        "playwright",
        "Playwright browsers",
        "ok",
        `${folders.join(", ")} in ${directory}${unchecked}`,
      )
    : check(
        "playwright",
        "Playwright browsers",
        "missing",
        `${absent.join(", ")} not found in ${directory}`,
        "pnpm exec playwright install chromium",
      );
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
    ? check(
        "game-assets",
        "Game assets",
        "ok",
        `${location} present; available releases: ${available}`,
      )
    : check(
        "game-assets",
        "Game assets",
        "missing",
        `${location} is absent; available releases: ${available}`,
        "Link pipeline/input to the local folder containing vX.Y.Z/assets; see “Local game files” in docs/game-version-update-protocol.md",
      );
};

const checkPnpmStore = (machine: Environment): CheckResult | undefined => {
  if (!hasText(machine.env.CODEX_THREAD_ID) && !hasText(machine.env.CODEX_SANDBOX)) {
    return undefined;
  }
  const label = "pnpm store outside the repo";
  const fix =
    "Set shell_environment_policy.set.pnpm_config_store_dir and sandbox_workspace_write.writable_roots in user-level ~/.codex/config.toml; see docs/machine-setup.md, Codex shells";
  const configured = machine.env.pnpm_config_store_dir;
  if (!hasText(configured)) {
    // Version 11 of pnpm reads only pnpm_config_* variables, so the npm_config_* spelling is silently
    // ignored.
    const detail = hasText(machine.env.npm_config_store_dir)
      ? "only the legacy npm_config_store_dir is set, which pnpm 11 ignores"
      : "pnpm_config_store_dir is unset; pnpm may create a repo-local .pnpm-store";
    return check("pnpm-store", label, "wrong", detail, fix);
  }
  if (!isAbsolute(configured) || isInside(configured, machine.root)) {
    return check("pnpm-store", label, "wrong", `${configured} is not outside the repo`, fix);
  }
  const database = join(configured, "v11", "index.db");
  const unwritable = [configured, ...(machine.exists(database) ? [database] : [])].find(
    (path) => !machine.writable(path),
  );
  if (hasText(unwritable)) {
    return check(
      "pnpm-store",
      label,
      "wrong",
      `${unwritable} is not writable from this shell`,
      fix,
    );
  }
  const effective = machine.run("pnpm", ["--dir", machine.root, "config", "get", "store-dir"]);
  if (!effective.ok) {
    const [reason] = effective.stdout.trim().split("\n");
    return check(
      "pnpm-store",
      label,
      "wrong",
      `pnpm could not report its store${reason ? `: ${reason}` : ""}`,
      fix,
    );
  }
  const resolved = effective.stdout.trim();
  return resolve(resolved) === resolve(configured)
    ? check("pnpm-store", label, "ok", resolved)
    : check("pnpm-store", label, "wrong", `pnpm uses ${resolved}, not ${configured}`, fix);
};

/** Checks that op-agent is available for local secret resolution. */
const checkOpAgent = (machine: Environment): CheckResult => {
  const result = machine.run("op-agent", ["--version"]);
  return result.ok
    ? check("op-agent", "1Password agent", "ok", "op-agent is available")
    : check(
        "op-agent",
        "1Password agent",
        "missing",
        "op-agent is not available",
        "Install the dotfiles 1Password wrapper (docs/machine-setup.md)",
      );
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
    return check(
      "r2-token",
      "R2 upload token",
      "ok",
      "R2_UPLOAD_TOKEN & CLOUDFLARE_ACCOUNT_ID are set",
    );
  }
  const unresolved = missing
    .filter(([, reference]) => !machine.run("op-agent", ["read", reference]).ok)
    .map(([name]) => name);
  if (unresolved.length > 0) {
    return check(
      "r2-token",
      "R2 upload token",
      "manual",
      `${unresolved.join(" & ")} ${unresolved.length === 1 ? "is" : "are"} not set`,
      "Install op-agent & add both values to “Mistria R2 upload token” (docs/machine-setup.md)",
    );
  }
  return check(
    "r2-token",
    "R2 upload token",
    "ok",
    "R2_UPLOAD_TOKEN & CLOUDFLARE_ACCOUNT_ID are set",
  );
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

/**
 * Reads `--for a,b` or `--for=a,b` from the arguments after the script path. Core is always
 * included; no flag selects every section. Throws on unknown sections or arguments.
 */
const parseSections = (args: string[]): Section[] => {
  const usage = `usage: node scripts/machine-doctor.ts [--for <section>[,<section>...]]; sections: ${SECTION_NAMES.join(", ")}`;
  if (args.length === 0) {
    return [...SECTION_NAMES];
  }
  const [flag, next] = args;
  const inline = flag.startsWith("--for=") ? flag.slice("--for=".length) : undefined;
  const value = inline ?? (flag === "--for" ? next : undefined);
  if (value === undefined || args.length > (inline === undefined ? 2 : 1)) {
    throw new Error(`unexpected arguments: ${args.join(" ")}\n${usage}`);
  }
  const names = value
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);
  const unknown = names.filter((name) => !Object.hasOwn(SECTIONS, name));
  if (names.length === 0 || unknown.length > 0) {
    throw new Error(
      `${names.length === 0 ? "no section named" : `unknown section: ${unknown.join(", ")}`}\n${usage}`,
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

const formatReport = (reports: SectionReport[]): string => {
  const marks: Record<CheckStatus, string> = {
    manual: "[todo]   ",
    missing: "[missing]",
    ok: "[ok]     ",
    wrong: "[wrong]  ",
  };
  const checked = reports.filter((report) => !report.skipped);
  const skipped = reports.filter((report) => report.skipped).map((report) => report.section);
  const lines = checked.flatMap(({ results, section }, index) => [
    ...(index > 0 ? [""] : []),
    `${SECTIONS[section].title}:`,
    ...results.flatMap((result) => [
      `${marks[result.status]} ${result.label}: ${result.detail}`,
      ...(result.status !== "ok" && hasText(result.fix) ? [`          fix: ${result.fix}`] : []),
    ]),
  ]);
  if (skipped.length > 0) {
    lines.push("", `Skipped: ${skipped.join(", ")}. Name a section in --for to check it.`);
  }
  const results = checked.flatMap((report) => report.results);
  const problems = results.filter(
    (result) => result.status === "missing" || result.status === "wrong",
  ).length;
  const todo = results.some((result) => result.status === "manual")
    ? " Steps marked [todo] are manual; see docs/machine-setup.md."
    : "";
  lines.push(
    "",
    problems === 0
      ? `All checked prerequisites pass.${todo}`
      : `${problems} prerequisite(s) need attention. This script changes nothing; follow docs/machine-setup.md.`,
  );
  return lines.join("\n");
};

type ProcessRunner = (
  command: string,
  args: string[] | undefined,
  options: SpawnSyncOptionsWithStringEncoding,
) => SpawnSyncReturns<string>;

const realEnvironment = (
  root: string,
  platform: NodeJS.Platform = process.platform,
  runProcess: ProcessRunner = (command, args, options) =>
    args ? spawnSync(command, args, options) : spawnSync(command, options),
): Environment => ({
  env: process.env,
  exists: existsSync,
  home: homedir(),
  list: (path) => {
    try {
      return readdirSync(path);
    } catch {
      return [];
    }
  },
  nodeVersion: process.versions.node,
  platform,
  read: (path): string | undefined => {
    try {
      return readFileSync(path, "utf8");
    } catch {
      return undefined;
    }
  },
  realpath: (path): string | undefined => {
    try {
      return realpathSync(path);
    } catch {
      return undefined;
    }
  },
  root,
  run: (command, args) => {
    const options: SpawnSyncOptionsWithStringEncoding = {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 20_000,
    };
    const windowsPnpm = platform === "win32" && command === "pnpm";
    if (windowsPnpm) {
      // `cmd.exe` starts successfully even when pnpm is absent. Check PATH before invoking the
      // shim so a shell-level failure cannot disguise a missing pnpm installation.
      const located = runProcess("where.exe", ["pnpm"], options);
      if (located.status === 1) {
        return { errorCode: "ENOENT", ok: false, stdout: "" };
      }
    }
    // Node spawns Windows .cmd shims such as pnpm.cmd only through a shell. Every other probe is
    // a real executable, so it runs without one and keeps paths with spaces (machine.root)
    // intact. The shell gets one string, since Node deprecates (DEP0190) shell with an args
    // array; pnpm's arguments are fixed literals, so joining them is safe.
    const result = windowsPnpm
      ? runProcess([command, ...args].join(" "), undefined, { ...options, shell: true })
      : runProcess(command, args, options);
    return {
      errorCode:
        result.error && "code" in result.error && typeof result.error.code === "string"
          ? result.error.code
          : undefined,
      ok: result.status === 0,
      // Both streams are null when the command can't start, which `join` turns into "".
      stdout: [result.stdout, result.stderr].join(""),
    };
  },
  writable: (path) => {
    try {
      accessSync(path, constants.W_OK);
      return true;
    } catch {
      return false;
    }
  },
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
