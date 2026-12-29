import type { SpawnSyncReturns } from "node:child_process";
import { spawnSync } from "node:child_process";
import {
  accessSync,
  constants,
  existsSync,
  readFileSync,
  readdirSync,
  realpathSync,
} from "node:fs";
import { homedir } from "node:os";

import type { DeepReadonly } from "#lib/utils/deep-readonly.js";
import type { CommandOutput, Environment } from "#scripts/machine-doctor/check";

interface ProbeOptions {
  readonly encoding: "utf8";
  readonly shell?: boolean;
  readonly stdio: readonly ["ignore", "pipe", "pipe"];
  readonly timeout: number;
}

type ProcessRunner = (
  command: string,
  args: readonly string[] | undefined,
  options: ProbeOptions,
) => SpawnSyncReturns<string>;

/** The function's result, or `fallback` when it throws. */
const attempt = <Value, Fallback>(read: () => Value, fallback: Fallback): Fallback | Value => {
  try {
    return read();
  } catch {
    return fallback;
  }
};

const PROBE_OPTIONS: ProbeOptions = {
  encoding: "utf8",
  stdio: ["ignore", "pipe", "pipe"],
  timeout: 20_000,
};

const toCommandOutput = ({
  error,
  status,
  stderr,
  stdout,
}: DeepReadonly<SpawnSyncReturns<string>>): CommandOutput => ({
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
const runWindowsPnpm = (runProcess: ProcessRunner, args: readonly string[]): CommandOutput => {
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
  runProcess: ProcessRunner = (command, args, { stdio, ...rest }) => {
    // Node's types want an array they could change.
    const options = { ...rest, stdio: [...stdio] };
    return args ? spawnSync(command, args, options) : spawnSync(command, options);
  },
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

export { realEnvironment };
export type { ProcessRunner };
