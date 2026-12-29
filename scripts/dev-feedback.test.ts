import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { afterEach, describe, expect, it, vi } from "vitest";

const tempDirs: string[] = [];
const wrappers: { childPidFile: string; wrapper: ReturnType<typeof spawn> }[] = [];

const killChild = (childPidFile: string): void => {
  if (!existsSync(childPidFile)) {
    return;
  }
  const childPid = Number(readFileSync(childPidFile, "utf8"));
  if (!Number.isSafeInteger(childPid) || childPid <= 0) {
    return;
  }
  try {
    process.kill(childPid, "SIGKILL");
  } catch (error) {
    if (!(error instanceof Error) || !("code" in error) || error.code !== "ESRCH") {
      throw error;
    }
  }
};

describe("dev:feedback signal handling", () => {
  afterEach(() => {
    for (const { childPidFile, wrapper } of wrappers.splice(0)) {
      if (wrapper.exitCode === null && wrapper.signalCode === null) {
        wrapper.kill("SIGKILL");
      }
      killChild(childPidFile);
    }
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("removes generated vars when the wrapper receives Ctrl+C", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "feedback-dev-signal-"));
    tempDirs.push(dir);
    const varsFile = path.join(dir, ".dev.vars");
    const childPidFile = path.join(dir, "child.pid");
    const fixture = path.join(dir, "wrapper.mjs");
    const script = path.resolve(import.meta.dirname, "dev-feedback.ts");
    writeFileSync(
      fixture,
      `import { spawn } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { waitForFeedbackDev } from ${JSON.stringify(pathToFileURL(script).href)};
const varsFile = process.env.FEEDBACK_TEST_VARS;
const childPidFile = process.env.FEEDBACK_TEST_CHILD_PID;
if (!varsFile || !childPidFile) throw new Error("Missing test fixture paths.");
const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
if (!child.pid) throw new Error("Could not start the fixture child.");
writeFileSync(childPidFile, String(child.pid));
writeFileSync(varsFile, "secret");
child.once("close", () => rmSync(childPidFile, { force: true }));
process.exitCode = await waitForFeedbackDev(child, () => rmSync(varsFile, { force: true }));
`,
    );
    const wrapper = spawn(process.execPath, ["--import", "tsx", fixture], {
      cwd: path.resolve(import.meta.dirname, ".."),
      env: {
        ...process.env,
        FEEDBACK_TEST_CHILD_PID: childPidFile,
        FEEDBACK_TEST_VARS: varsFile,
      },
      stdio: "ignore",
    });
    wrappers.push({ childPidFile, wrapper });

    await vi.waitFor(() => {
      expect(existsSync(varsFile)).toBe(true);
      expect(existsSync(childPidFile)).toBe(true);
    });
    if (wrapper.pid === undefined) {
      throw new Error("Could not start the dev:feedback signal fixture.");
    }
    process.kill(wrapper.pid, "SIGINT");
    const exited = Promise.withResolvers<[null | number, NodeJS.Signals | null]>();
    wrapper.once("close", (exitCode, exitSignal) => {
      exited.resolve([exitCode, exitSignal]);
    });
    const [code, signal] = await exited.promise;

    expect(code).toBe(130);
    expect(signal).toBeNull();
    expect(existsSync(varsFile)).toBe(false);
  });
});
