import type { SpawnSyncReturns } from "node:child_process";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const outputOrError = (result: SpawnSyncReturns<string>) => result.stderr || result.stdout;
const writeNestedWorktreeTsconfig = (checkout: string) => {
  const worktree = join(checkout, "worktree");
  const generated = join(worktree, "node_modules", "$app");
  const tsconfig = JSON.stringify({ extends: "$app/tsconfig" });
  mkdirSync(join(generated, "tsconfig"), { recursive: true });
  writeFileSync(join(checkout, "tsconfig.json"), tsconfig);
  writeFileSync(join(worktree, "tsconfig.json"), tsconfig);
  writeFileSync(join(generated, "tsconfig.json"), "{}");
  writeFileSync(join(worktree, "package.json"), "{}");
  writeFileSync(join(worktree, "index.js"), "");
  return worktree;
};

describe("the Knip config", () => {
  it("loads the worktree tsconfig when an ancestor checkout has not run SvelteKit sync", () => {
    const checkout = mkdtempSync(join(tmpdir(), "mistria-knip-"));
    try {
      const worktree = writeNestedWorktreeTsconfig(checkout);

      const cli = fileURLToPath(new URL("../bin/knip.js", import.meta.resolve("knip")));
      const result = spawnSync(process.execPath, [cli], { cwd: worktree, encoding: "utf8" });

      expect(result.error).toBeUndefined();

      const diagnostics = outputOrError(result)
        .split("\n")
        .filter((line) => line.length < 500)
        .join("\n");

      expect([result.status, diagnostics]).toStrictEqual([0, expect.any(String)]);
    } finally {
      rmSync(checkout, { recursive: true });
    }
  });
});
