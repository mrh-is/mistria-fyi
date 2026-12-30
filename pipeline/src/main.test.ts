import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { describe, expect, it, onTestFinished } from "vitest";

import { defaultSteamAssetsDir } from "./parse/assets-zip.js";
import { writeStoredZipFixture } from "./test-helpers.js";

const runPipeline = (args: readonly string[], env: NodeJS.ProcessEnv = {}) =>
  spawnSync(process.execPath, ["--import=tsx", `${import.meta.dirname}/main.ts`, ...args], {
    cwd: import.meta.dirname,
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
const expectedInstallPath = (home: string) =>
  defaultSteamAssetsDir(process.platform, home) ?? "none on this platform";
const expectPipelineHelpFlags = (result: ReturnType<typeof runPipeline>) => {
  for (const flag of [
    "--version",
    "--sprites",
    "--villager-sprites-only",
    "--parse-only",
    "--parse-profile",
  ]) {
    expect(result.stdout).toContain(`  ${flag}`);
  }
};

describe("pipeline CLI", () => {
  it("prints its flags & default paths for --help without the game installed", () => {
    const home = mkdtempSync(join(tmpdir(), "mistria-pipeline-help-"));
    onTestFinished(() => {
      rmSync(home, { recursive: true });
    });
    const result = runPipeline(["--", "--help"], { HOME: home, MISTRIA_ASSETS: undefined });

    expect({ status: result.status, stderr: result.stderr }).toStrictEqual({
      status: 0,
      stderr: "",
    });

    expectPipelineHelpFlags(result);
    const installDir = expectedInstallPath(home);

    expect(result.stdout).toContain(`  Assets        MISTRIA_ASSETS, or else ${installDir}\n`);

    const root = resolve(import.meta.dirname, "../..");

    expect(result.stdout).toContain(`  Tracker data  ${resolve(root, "src/lib/data")}\n`);
    expect(result.stdout).toContain(
      `  Sprites       ${resolve(root, "pipeline/output/sprites")}\n`,
    );
  });

  it("rejects unknown flags before resolving an assets path", () => {
    const result = runPipeline(["--sprite"]);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Unknown option: --sprite");
  });

  it("rejects a zip-only full run before parsing its contents", () => {
    const zipPath = writeStoredZipFixture({ "fiddle/broken.toml": "invalid = [" });
    const result = runPipeline([dirname(zipPath)]);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Full pipeline extraction requires an on-disk fiddle/");
    expect(result.stderr).not.toContain("Failed to parse");
  });

  it("runs a version-independent parse smoke test directly against a zip", () => {
    const zipPath = writeStoredZipFixture({ "fiddle/future/new.toml": "enabled = true" });
    const result = runPipeline([dirname(zipPath), "--parse-only"]);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Parse-only structural smoke test passed");
  });
});
