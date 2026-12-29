import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";

import { describe, expect, it } from "vitest";

import { toPosixPath } from "#scripts/lib/paths";

import { runNode } from "./run-node.js";
import { trackedTestFiles as trackedTestFilesIn } from "./tracked-test-files.js";

/**
 * Every tracked test file must run somewhere, and exactly once. A file no project includes (or one
 * a project's exclude swallows) passes silently forever; a file two projects include runs twice.
 * This asks Vitest itself which project owns each file, so it checks the real include & exclude
 * resolution rather than a copy of the globs.
 */

const root = join(import.meta.dirname, "..");

interface ListedFile {
  file: string;
  projectName: string;
}

/** The environment variables CI sets to skip test files a pull request can't affect. */
const gates = ["VITEST_RELAY_CHANGED", "VITEST_SCRIPTS_CHANGED"] as const;

/**
 * Every test file Vitest's projects collect, as repo-relative paths with their project names. Each
 * gate in `unchanged` is set to "false"; the others are unset, whatever this run's environment says.
 */
const listProjectFiles = async (
  unchanged: readonly (typeof gates)[number][],
): Promise<ListedFile[]> => {
  const outputDirectory = mkdtempSync(join(tmpdir(), "vitest-projects-"));
  try {
    const outputFile = join(outputDirectory, "list.json");
    const env = {
      ...Object.fromEntries(
        Object.entries(process.env).filter(
          ([name]) => !(gates as readonly string[]).includes(name),
        ),
      ),
      ...Object.fromEntries(unchanged.map((gate) => [gate, "false"])),
      // The two list subprocesses initialize Vite concurrently. Each needs its own cache.
      MISTRIA_VITEST_LIST_CACHE_DIR: join(outputDirectory, "vite-cache"),
    };
    await runNode(
      [join(root, "node_modules/vitest/vitest.mjs"), "list", "--filesOnly", `--json=${outputFile}`],
      { cwd: root, env },
    );
    return (JSON.parse(readFileSync(outputFile, "utf8")) as ListedFile[]).map((entry) => ({
      file: toPosixPath(relative(root, entry.file)),
      projectName: entry.projectName,
    }));
  } finally {
    rmSync(outputDirectory, { force: true, recursive: true });
  }
};

const trackedTestFiles = () => trackedTestFilesIn(root);

const byFile = (left: ListedFile, right: ListedFile) => left.file.localeCompare(right.file);

// Both listings load the full Vite config; running them together halves the probe's wall time.
// Each extra listing costs about 3 s on CI's two cores, so one listing covers every gate.
const listProjects = async (): Promise<{ files: ListedFile[]; gated: ListedFile[] }> => {
  const [files, gated] = await Promise.all([listProjectFiles([]), listProjectFiles(gates)]);
  // Other suites write short-lived, untracked probe tests (such as lint-ownership's
  // `src/lib/sync/lint-probe-*/blocked.test.ts`) while these listings run. Only tracked files count.
  const tracked = new Set(trackedTestFiles());
  return {
    files: files.filter(({ file }) => tracked.has(file)),
    gated: gated.filter(({ file }) => tracked.has(file)),
  };
};
const isNodeToolTest = (file: string) => file.startsWith("relay/") || file.startsWith("scripts/");

const misplacedPipelineTest = (entry: ListedFile) =>
  entry.file.startsWith("pipeline/") && !["assets", "pipeline"].includes(entry.projectName);

describe("projects in Vitest", { timeout: 60_000 }, () => {
  let sharedListing: Promise<{ files: ListedFile[]; gated: ListedFile[] }> | undefined;

  /** The first test to ask pays for the listings; the rest share them. */
  const getListing = (): Promise<{ files: ListedFile[]; gated: ListedFile[] }> => {
    sharedListing ??= listProjects();
    return sharedListing;
  };

  it("run every tracked test file", async () => {
    const { files } = await getListing();
    const listedFiles = new Set(files.map((entry) => entry.file));

    expect(trackedTestFiles().filter((file) => !listedFiles.has(file))).toStrictEqual([]);
  });

  // These load browser fixtures or app modules, which app & test changes
  // can break. Every other scripts/ test reads only scripts/, pipeline/, & the CI filter's inputs.
  it("exclude only the relay & other scripts/ tests when every gate is off", async () => {
    const { files, gated } = await getListing();
    const alwaysRun = [
      "scripts/playwright-satoshi.test.ts",
      "scripts/sprites/sprite-manifest.test.ts",
    ];
    const gatedTests = trackedTestFiles().filter((entry) => isNodeToolTest(entry));

    expect(gatedTests).toStrictEqual(
      expect.arrayContaining([...alwaysRun, "relay/worker.test.ts"]),
    );

    const kept = new Set(gated.map(({ file }) => file));

    expect(
      files
        .filter(({ file }) => !kept.has(file))
        .map(({ file }) => file)
        .toSorted(),
    ).toStrictEqual(gatedTests.filter((file) => !alwaysRun.includes(file)).toSorted());
    // Every file the gated listing keeps stays in its project.
    expect(gated.toSorted(byFile)).toStrictEqual(
      files.filter(({ file }) => kept.has(file)).toSorted(byFile),
    );
  });

  it("run each test file in exactly one project", async () => {
    const { files } = await getListing();
    const projectsByFile = Map.groupBy(files, (entry) => entry.file);
    const duplicates = [...projectsByFile]
      .filter(([, entries]) => entries.length > 1)
      .map(([file, entries]) => `${file}: ${entries.map((entry) => entry.projectName).join(", ")}`);

    expect(duplicates).toStrictEqual([]);
  });

  it("keep pipeline tests out of the app projects", async () => {
    const { files } = await getListing();
    const misplaced = files.filter((entry) => misplacedPipelineTest(entry));

    expect(misplaced).toStrictEqual([]);
  });
});
