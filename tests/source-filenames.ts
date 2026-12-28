import { readdirSync } from "node:fs";
import { posix } from "node:path";

const kebab = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

/** Repo-relative paths with `/` separators on every platform. */
function walk(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? walk(posix.join(directory, entry.name))
      : [posix.join(directory, entry.name)],
  );
}

function violates(path: string): boolean {
  const name = posix.basename(path);
  const stem = name.replace(/^\+/u, "").split(".")[0] ?? "";
  // Generated or framework files have their own conventions.
  return stem !== "" && !stem.startsWith("$") && !kebab.test(stem);
}

export function sourceFilenameOffenders(directory: string): string[] {
  return walk(directory).filter((path) => /\.(?:svelte|ts)$/u.test(path) && violates(path));
}
