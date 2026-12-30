import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";

import { hasText } from "#lib/utils/has-text.ts";
import { anything, isRecord, object, optional, parseJson, string } from "#scripts/lib/check-json";
import { pnpmCommand } from "#scripts/lib/pnpm-command";

interface HookInput {
  readonly cwd?: string;
  readonly hook_event_name?: string;
  /** Nothing here reads `session_id`, `timestamp`, or `tool_use_id`, & their types vary by client. */
  readonly session_id?: unknown;
  readonly timestamp?: unknown;
  /** Its shape depends on the tool, so each reader narrows the parts it needs. */
  readonly tool_input?: unknown;
  readonly tool_name?: string;
  readonly tool_use_id?: unknown;
}

const hookInput = object<HookInput>({
  cwd: optional(string),
  hook_event_name: optional(string),
  session_id: anything,
  timestamp: anything,
  tool_input: anything,
  tool_name: optional(string),
  tool_use_id: anything,
});

const readHookInput = (): HookInput => parseJson(readFileSync(0, "utf8"), "hook input", hookInput);

/** Resolve existing symlinks, including the parent of a file that hasn't been created yet. */
const canonicalPath = (cwd: string, target: string): string => {
  const absolute = resolve(cwd, target);
  if (existsSync(absolute)) {
    return realpathSync(absolute);
  }
  const parent = dirname(absolute);
  return parent === absolute
    ? absolute
    : resolve(canonicalPath(cwd, parent), relative(parent, absolute));
};

/** File tools & the path headers of Codex's patch format; never inspect patch content. */
const editPaths = (input: HookInput): string[] => {
  const text = typeof input.tool_input === "string" ? input.tool_input : undefined;
  const tool = isRecord(input.tool_input) ? input.tool_input : {};
  if (text !== undefined || input.tool_name === "apply_patch") {
    const patch = text ?? tool.command;
    return typeof patch === "string"
      ? [
          ...patch.matchAll(
            /^\*\*\* (?:Add File|Update File|Delete File|Move to): (?<path>.+)$/gmu,
          ),
        ].map((match) => match[1].trim())
      : [];
  }
  return [tool.file_path, tool.notebook_path, tool.path].filter(
    (value): value is string => typeof value === "string" && value !== "",
  );
};

interface CommandResult {
  readonly output: string;
  readonly status: number;
}

type RunCommand = (args: readonly string[], cwd: string) => CommandResult;

const runPnpm = (args: readonly string[], cwd: string): CommandResult => {
  const command = pnpmCommand(args);
  const result = spawnSync(command.command, command.args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 8_388_608,
    shell: command.shell,
  });
  return {
    // Both streams are null when the command can't start, which `join` turns into "".
    output: result.error?.message ?? [result.stdout, result.stderr].join(""),
    status: result.status ?? 1,
  };
};

const repositoryRoot = (cwd: string): string => {
  const result = spawnSync("git", ["rev-parse", "--show-toplevel"], { cwd, encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(
      result.error?.message ?? (result.stderr.trim() || "Could not find repository root"),
    );
  }
  return canonicalPath(cwd, result.stdout.trim());
};

const commonDirOf = (directory: string): string | undefined => {
  const result = spawnSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], {
    cwd: directory,
    encoding: "utf8",
  });
  return result.status === 0 ? realpathSync(result.stdout.trim()) : undefined;
};

/** Whether `directory` is a checkout (main or linked) of the repository holding `origin`. */
const sameRepository = (origin: string, directory: string): boolean => {
  const target = commonDirOf(directory);
  return target !== undefined && target === commonDirOf(origin);
};

/** The exit code of a fatal Git error. */
const GIT_FATAL = 128;

/** The checkout's shared Git directory. Unlike `commonDirOf`, it throws when Git can't say. */
const commonDirectory = (directory: string): string => {
  const common = spawnSync("git", ["rev-parse", "--git-common-dir"], {
    cwd: directory,
    encoding: "utf8",
  });
  if (common.status !== 0) {
    throw new Error(
      common.error?.message ?? (common.stderr.trim() || "Could not resolve Git common directory"),
    );
  }
  return canonicalPath(directory, common.stdout.trim());
};

/** Hooks apply only to the event checkout & linked worktrees of the configured project. */
const hookRepositoryRoot = (cwd: string): string | undefined => {
  const result = spawnSync("git", ["rev-parse", "--show-toplevel"], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, LC_ALL: "C" },
  });
  if (result.status === GIT_FATAL && /^fatal: not a git repository/mu.test(result.stderr)) {
    return undefined;
  }
  if (result.status !== 0) {
    throw new Error(
      result.error?.message ?? (result.stderr.trim() || "Could not find repository root"),
    );
  }
  const root = canonicalPath(cwd, result.stdout.trim());
  const project = process.env.CLAUDE_PROJECT_DIR;
  return hasText(project) && commonDirectory(root) !== commonDirectory(project) ? undefined : root;
};

/**
 * Paths with unresolved index stages, relative to the repository root. Index state, not conflict
 * markers, is the boundary: Git's alternate conflict styles & marker sizes defeat a text check.
 */
const unmergedFiles = (cwd: string): Set<string> => {
  const result = spawnSync("git", ["diff", "--name-only", "--diff-filter=U", "-z"], {
    cwd: repositoryRoot(cwd),
    encoding: "utf8",
  });
  if (result.status !== 0) {
    throw new Error(
      result.error?.message ?? (result.stderr.trim() || "Could not list unmerged files"),
    );
  }
  return new Set(result.stdout.split("\0").filter(Boolean));
};

export {
  canonicalPath,
  editPaths,
  hookRepositoryRoot,
  readHookInput,
  repositoryRoot,
  runPnpm,
  sameRepository,
  unmergedFiles,
};
export type { CommandResult, HookInput, RunCommand };
