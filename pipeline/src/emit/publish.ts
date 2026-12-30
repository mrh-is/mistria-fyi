import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export interface StagedFile {
  readonly content: string;
  readonly path: string;
}

/** Writes staged text outputs to disk. Call only after every pipeline validation passes. */
export const publishFiles = (staged: readonly StagedFile[]): void => {
  for (const { content, path } of staged) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  }
};
