import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  TRACKER_DATA_PATH,
  diffJson,
  formatChange,
  formatSummary,
  runDataDiff,
} from "./data-diff.js";

describe("diffJson: object paths & keyed arrays", () => {
  it("reports nothing for equal data, regardless of key order", () => {
    expect(
      diffJson({ stock: 1, tiers: { floors: [1, 2] } }, { stock: 1, tiers: { floors: [1, 2] } }),
    ).toStrictEqual([]);
  });

  it("reports added, removed, & changed object paths", () => {
    const from = { quests: { fetch: { iron: { reward: 100 }, wood: { reward: 5 } } } };
    const to = {
      quests: { fetch: { copper: { reward: 7 }, iron: { reward: 120, visibility: "seal" } } },
    };

    expect(diffJson(from, to).map((change) => formatChange(change))).toStrictEqual([
      '- quests.fetch.wood: {"reward":5}',
      '+ quests.fetch.copper: {"reward":7}',
      "~ quests.fetch.iron.reward: 100 → 120",
      '+ quests.fetch.iron.visibility: "seal"',
    ]);
  });

  it("brackets keys that are not identifiers", () => {
    expect(diffJson({ "a-b": { "1": true } }, { "a-b": { "1": false } })).toStrictEqual([
      { from: true, kind: "changed", path: '["a-b"]["1"]', to: false },
    ]);
  });

  it("matches id-keyed object arrays by id", () => {
    const from = {
      sources: [
        { count: 1, id: "a" },
        { count: 2, id: "b" },
      ],
    };
    const to = {
      sources: [
        { count: 3, id: "c" },
        { count: 4, id: "b" },
      ],
    };

    expect(diffJson(from, to).map((change) => formatChange(change))).toStrictEqual([
      '- sources[id=a]: {"count":1,"id":"a"}',
      '+ sources[id=c]: {"count":3,"id":"c"}',
      "~ sources[id=b].count: 2 → 4",
    ]);
  });

  it("reports an id-keyed reorder as one order line", () => {
    expect(
      diffJson({ items: [{ id: "a" }, { id: "b" }] }, { items: [{ id: "b" }, { id: "a" }] }),
    ).toStrictEqual([{ from: ["a", "b"], kind: "changed", path: "items (order)", to: ["b", "a"] }]);
  });

  it("quotes ids that are not identifiers", () => {
    expect(
      diffJson({ items: [{ count: 1, id: "x].y" }] }, { items: [{ count: 2, id: "x].y" }] }),
    ).toStrictEqual([{ from: 1, kind: "changed", path: 'items[id="x].y"].count', to: 2 }]);
  });
});

describe("diffJson: array order & summaries", () => {
  it("labels a root reorder", () => {
    expect(diffJson([1, 2], [2, 1])).toStrictEqual([
      { from: [1, 2], kind: "changed", path: "(root) (order)", to: [2, 1] },
    ]);
  });

  it("treats unique scalar arrays as ordered sets", () => {
    expect(diffJson({ order: ["a", "b", "c"] }, { order: ["x", "a", "c"] })).toStrictEqual([
      { kind: "removed", path: "order[]", value: "b" },
      { kind: "added", path: "order[]", value: "x" },
    ]);
    expect(diffJson({ order: ["a", "b"] }, { order: ["b", "a"] })).toStrictEqual([
      { from: ["a", "b"], kind: "changed", path: "order (order)", to: ["b", "a"] },
    ]);
  });

  it("compares other arrays by index", () => {
    expect(diffJson({ tiers: [1, 1, 2] }, { tiers: [1, 3] })).toStrictEqual([
      { from: 1, kind: "changed", path: "tiers[1]", to: 3 },
      { kind: "removed", path: "tiers[2]", value: 2 },
    ]);
  });

  it("reports type changes as a single change", () => {
    expect(diffJson({ wood: { reward: 1 } }, { wood: [1] })).toStrictEqual([
      { from: { reward: 1 }, kind: "changed", path: "wood", to: [1] },
    ]);
    expect(diffJson(1, 2)).toStrictEqual([{ from: 1, kind: "changed", path: "(root)", to: 2 }]);
  });

  it("summarizes counts by kind", () => {
    expect(formatSummary(diffJson({ iron: 1, wood: 2 }, { copper: 4, iron: 3 }))).toBe(
      "1 added, 1 removed, 1 changed",
    );
  });
});

const repoWith = (committed: unknown): string => {
  const dir = mkdtempSync(join(tmpdir(), "data-diff-"));
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "commit.gpgsign=false", ...args], { cwd: dir, stdio: "pipe" });
  git("init", "-q");
  mkdirSync(dirname(join(dir, TRACKER_DATA_PATH)), { recursive: true });
  writeFileSync(join(dir, TRACKER_DATA_PATH), JSON.stringify(committed));
  git("add", ".");
  git("-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "base");
  return dir;
};

describe(runDataDiff, () => {
  let root: string | undefined;

  afterEach(() => {
    if (root !== undefined) {
      rmSync(root, { force: true, recursive: true });
      root = undefined;
    }
  });

  it("reports no changes when the working copy matches the ref, even if reformatted", () => {
    root = repoWith({ wood: { reward: 1 } });
    writeFileSync(
      join(root, TRACKER_DATA_PATH),
      `${JSON.stringify({ wood: { reward: 1 } }, undefined, 2)}\n`,
    );

    expect(runDataDiff(root, "HEAD")).toStrictEqual(["No tracker data changes from HEAD."]);
  });

  it("lists path-level changes when the working copy differs", () => {
    root = repoWith({ wood: { reward: 1 } });
    writeFileSync(join(root, TRACKER_DATA_PATH), JSON.stringify({ wood: { reward: 2 } }));

    expect(runDataDiff(root, "HEAD")).toStrictEqual([
      "Tracker data changes from HEAD to the working copy:",
      "~ wood.reward: 1 → 2",
      "0 added, 0 removed, 1 changed",
    ]);
  });

  it("throws when the ref doesn't exist", () => {
    const repo = repoWith({});
    root = repo;

    expect(() => runDataDiff(repo, "no-such-ref")).toThrow("no-such-ref");
  });
});
