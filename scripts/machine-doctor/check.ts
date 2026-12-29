type CheckStatus = "manual" | "missing" | "ok" | "wrong";

interface CheckResult {
  readonly detail: string;
  /** Exact command or step that resolves a missing or wrong result. */
  readonly fix?: string;
  readonly id: string;
  readonly label: string;
  readonly status: CheckStatus;
}

interface CommandOutput {
  readonly errorCode?: string;
  readonly ok: boolean;
  readonly stdout: string;
}

/** Everything the checks read from the machine, injectable so tests need no real tools. */
interface Environment {
  readonly env: Readonly<NodeJS.ProcessEnv>;
  readonly exists: (path: string) => boolean;
  readonly home: string;
  readonly list: (path: string) => string[];
  readonly nodeVersion: string;
  readonly platform: NodeJS.Platform;
  readonly read: (path: string) => string | undefined;
  readonly realpath: (path: string) => string | undefined;
  readonly root: string;
  readonly run: (command: string, args: readonly string[]) => CommandOutput;
  readonly writable: (path: string) => boolean;
}

type Version = readonly [number, number, number];

const parseVersion = (text: string): undefined | Version => {
  const groups = /(?<major>\d+)\.(?<minor>\d+)\.(?<patch>\d+)/u.exec(text)?.groups;
  return groups ? [Number(groups.major), Number(groups.minor), Number(groups.patch)] : undefined;
};

interface CheckDetails {
  readonly detail: string;
  readonly fix?: string;
  readonly status: CheckStatus;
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

const compareVersions = (
  left: readonly [number, number, number],
  right: readonly [number, number, number],
): number => left[0] - right[0] || left[1] - right[1] || left[2] - right[2];

/** Homebrew's versioned formulae are keg-only, so each install also links the binary. */
const brewVersioned = (formula: string): string =>
  `brew install ${formula} && brew link --force ${formula}`;

export { brewVersioned, check, compareVersions, installHint, missingTool, parseVersion };
export type { CheckResult, CheckStatus, CommandOutput, Environment, Version };
