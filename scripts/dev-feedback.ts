import "#scripts/lib/require-pinned-node";
import { spawn, spawnSync } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { rmSync } from "node:fs";
import path from "node:path";

import { pnpmCommand } from "#scripts/lib/pnpm-command";

/** Shells report a signal as 128 plus its number. */
const SIGINT_EXIT_CODE = 130;
const SIGTERM_EXIT_CODE = 143;

const repoRoot = path.resolve(import.meta.dirname, "..");

type FeedbackDevChild = Pick<ChildProcess, "kill" | "on">;

interface SignalSource {
  readonly off: (event: "exit" | NodeJS.Signals, listener: () => void) => SignalSource;
  readonly on: (signal: NodeJS.Signals, listener: () => void) => SignalSource;
  readonly once: (event: "exit", listener: () => void) => SignalSource;
}

const feedbackExitCode = (code: null | number, signal: NodeJS.Signals | null): number => {
  if (code !== null) {
    return code;
  }
  if (signal === "SIGINT") {
    return SIGINT_EXIT_CODE;
  }
  return signal === "SIGTERM" ? SIGTERM_EXIT_CODE : 1;
};

/** Passes interrupts on to the child. Returns a function that stops doing so. */
const forwardSignals = (child: FeedbackDevChild, signals: SignalSource): (() => void) => {
  const onSigint = (): void => {
    child.kill("SIGINT");
  };
  const onSigterm = (): void => {
    child.kill("SIGTERM");
  };
  signals.on("SIGINT", onSigint);
  signals.on("SIGTERM", onSigterm);
  return () => {
    signals.off("SIGINT", onSigint);
    signals.off("SIGTERM", onSigterm);
  };
};

const waitForFeedbackDev = async (
  child: FeedbackDevChild,
  cleanup: () => void,
  signals: SignalSource = process,
): Promise<number> => {
  const { promise, resolve } = Promise.withResolvers<number>();
  let finished = false;
  const stopForwarding = forwardSignals(child, signals);
  const finish = (code: number): void => {
    if (!finished) {
      finished = true;
      cleanup();
      stopForwarding();
      resolve(code);
    }
    signals.off("exit", cleanup);
  };
  signals.once("exit", cleanup);
  child.on("close", (code, signal) => {
    finish(feedbackExitCode(code, signal));
  });
  child.on("error", (error) => {
    console.error(error.message);
    finish(1);
  });
  return promise;
};

const startFeedbackDev = async (
  env: Readonly<NodeJS.ProcessEnv> = process.env,
): Promise<number> => {
  const injected = spawnSync(
    "op-agent",
    ["inject", "-i", ".dev.vars.op", "-o", ".dev.vars", "-f"],
    { cwd: repoRoot, env, stdio: "inherit" },
  );
  if (injected.error && (injected.error as NodeJS.ErrnoException).code === "ENOENT") {
    console.error("op-agent is not installed; see docs/machine-setup.md.");
    return 1;
  }
  if (injected.status !== 0) {
    return injected.status ?? 1;
  }

  const pnpm = pnpmCommand(["exec", "vite", "dev"], env);
  const child = spawn(pnpm.command, pnpm.args, {
    cwd: repoRoot,
    env,
    shell: pnpm.shell,
    stdio: "inherit",
  });
  return waitForFeedbackDev(child, () => {
    rmSync(path.join(repoRoot, ".dev.vars"), { force: true });
  });
};

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  process.exitCode = await startFeedbackDev();
}

export { startFeedbackDev, waitForFeedbackDev };
