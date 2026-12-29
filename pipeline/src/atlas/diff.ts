import { compareStrings } from "../ordering.js";
import type { AssetAtlas, FiddleFileInventory } from "./inventory.js";

/** What changed between two versions' atlases. */
interface AtlasDiff {
  readonly after: string;
  readonly before: string;
  readonly fiddle: {
    readonly added: readonly string[];
    readonly changed: readonly FiddleFileDiff[];
    readonly removed: readonly string[];
  };
  readonly files: {
    readonly added: readonly string[];
    readonly removed: readonly string[];
  };
}

/** One fiddle root present in both versions whose top-level keys or their shapes changed. */
interface FiddleFileDiff {
  readonly addedKeys: readonly string[];
  readonly removedKeys: readonly string[];
  readonly reshapedKeys: readonly ReshapedKey[];
  readonly rootPath: string;
}

interface ReshapedKey {
  readonly after: string;
  readonly before: string;
  readonly key: string;
}

/** Compares two atlases: files across every folder, then fiddle roots & their top-level keys. */
const diffAtlases = (before: AssetAtlas, after: AssetAtlas): AtlasDiff => {
  const beforeFiles = new Set(before.folders.flatMap((folder) => folder.files));
  const afterFiles = new Set(after.folders.flatMap((folder) => folder.files));
  const beforeRoots = new Map(before.fiddle.map((file) => [file.rootPath, file]));
  const afterRoots = new Map(after.fiddle.map((file) => [file.rootPath, file]));

  const changed: FiddleFileDiff[] = [];
  const addDiff = (rootPath: string, afterFile: FiddleFileInventory): void => {
    const beforeFile = beforeRoots.get(rootPath);
    if (!beforeFile) {
      return;
    }
    const diff = diffFiddleFile(beforeFile, afterFile);
    if (diff) {
      changed.push(diff);
    }
  };
  for (const [rootPath, afterFile] of afterRoots) {
    addDiff(rootPath, afterFile);
  }

  return {
    after: after.version,
    before: before.version,
    fiddle: {
      added: missingFrom(afterRoots.keys(), beforeRoots),
      changed: changed.toSorted((left, right) => compareStrings(left.rootPath, right.rootPath)),
      removed: missingFrom(beforeRoots.keys(), afterRoots),
    },
    files: {
      added: missingFrom(afterFiles, beforeFiles),
      removed: missingFrom(beforeFiles, afterFiles),
    },
  };
};

const diffFiddleFile = (
  before: FiddleFileInventory,
  after: FiddleFileInventory,
): FiddleFileDiff | undefined => {
  const beforeKeys = new Map(Object.entries(before.keys));
  const afterKeys = new Map(Object.entries(after.keys));
  const reshapedKeys: ReshapedKey[] = [];
  for (const [key, afterShape] of afterKeys) {
    const beforeShape = beforeKeys.get(key);
    if (beforeShape !== undefined && beforeShape !== afterShape) {
      reshapedKeys.push({ after: afterShape, before: beforeShape, key });
    }
  }
  const diff = {
    addedKeys: missingFrom(afterKeys.keys(), beforeKeys),
    removedKeys: missingFrom(beforeKeys.keys(), afterKeys),
    reshapedKeys: reshapedKeys.toSorted((left, right) => compareStrings(left.key, right.key)),
    rootPath: after.rootPath,
  };
  const unchanged =
    diff.addedKeys.length === 0 && diff.removedKeys.length === 0 && reshapedKeys.length === 0;
  return unchanged ? undefined : diff;
};

const missingFrom = (
  candidates: Iterable<string>,
  other: Readonly<{ has: (value: string) => boolean }>,
): string[] => [...candidates].filter((value) => !other.has(value)).toSorted(compareStrings);

export { diffAtlases };
export type { AtlasDiff, FiddleFileDiff, ReshapedKey };
