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

/** Homebrew's versioned formulae are keg-only, so each install also links the binary. */
const brewVersioned = (formula: string): string =>
  `brew install ${formula} && brew link --force ${formula}`;

export { brewVersioned, check, compareVersions, installHint, missingTool, parseVersion };
export type { CheckResult, CheckStatus, CommandOutput, Environment, Version };
