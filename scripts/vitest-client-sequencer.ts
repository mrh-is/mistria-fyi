import { createHash } from "node:crypto";
import path from "node:path";

import { BaseSequencer } from "vitest/node";
import type { TestSpecification } from "vitest/node";

const isSharedClient = (file: { project: { name: string } }) => file.project.name === "client";

/**
 * Varies which shared client file follows which while preserving Vitest’s order for other
 * projects. It sorts by a seeded hash of each path, so a seed works with cold & warm caches.
 */
export const shuffleSharedClientFiles = <
  TestFile extends { moduleId: string; project: { name: string } },
>(
  files: readonly TestFile[],
  seed: number,
  root: string,
): TestFile[] => {
  const shuffled = files
    .filter((file) => isSharedClient(file))
    .map((file) => ({
      file,
      key: createHash("sha256")
        .update(`${seed}:${path.relative(root, file.moduleId)}`)
        .digest("hex"),
    }))
    .toSorted((left, right) => left.key.localeCompare(right.key))
    .map(({ file }) => file)
    .values();
  return files.map((file) => (isSharedClient(file) ? (shuffled.next().value ?? file) : file));
};

export default class SharedClientSequencer extends BaseSequencer {
  override async sort(files: TestSpecification[]): Promise<TestSpecification[]> {
    // oxlint-disable-next-line unicorn/no-array-sort -- Vitest's sequencer API names this method sort; it is not Array.sort.
    const ordered = await super.sort(files);
    if (files.filter((file) => isSharedClient(file)).length < 2) {
      return ordered;
    }

    const { root, sequence } = this.ctx.config;
    this.ctx.logger.log(`Shuffling shared client files with seed ${sequence.seed}`);
    return shuffleSharedClientFiles(ordered, sequence.seed, root);
  }
}
