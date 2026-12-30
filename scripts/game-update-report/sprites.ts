import { existsSync } from "node:fs";

import type { DataComparison } from "#scripts/game-update-report/compare-data";
import type { PendingUpload, R2UploadTree } from "#scripts/lib/r2-upload";
import { findPendingUploads, listFiles, r2UploadOptionsFromEnv } from "#scripts/lib/r2-upload";
import { SPRITE_CACHE_CONTROL } from "#scripts/sprites/upload-sprites";

/** The sprite check: skipped on request, or the objects the upload dry run would still send. */
type SpriteCheck =
  | {
      readonly kind: "checked";
      readonly pending: readonly PendingUpload[];
      readonly staged: number;
      readonly unstaged: readonly string[];
    }
  | { readonly kind: "skipped" };

const SPRITE_KINDS = ["items", "villagers"] as const;

const spriteKind = (key: string): string => {
  for (const kind of SPRITE_KINDS) {
    if (key.startsWith(`sprites/${kind}/`)) {
      return kind;
    }
  }
  return "other";
};

const spriteTree = (directory: string): R2UploadTree => ({
  cacheControl: SPRITE_CACHE_CONTROL,
  contentType: "image/webp",
  dir: directory,
  extension: ".webp",
  keyPrefix: "sprites/",
  skipMode: "etag",
});

/** The staged sprite paths each added item & villager would need. */
const expectedSprites = (comparison: DataComparison): string[] =>
  SPRITE_KINDS.flatMap((kind) =>
    (comparison.domains.find((domain) => domain.name === kind)?.added ?? []).map(
      (id) => `${kind}/${id}.webp`,
    ),
  );

/** The staged sprites. The uploader refuses a tree with any other file, so this does too. */
const listStagedSprites = async (directory: string): Promise<string[]> => {
  const files = existsSync(directory) ? await listFiles(directory) : [];
  const nonWebp = files.filter((file) => !file.endsWith(".webp"));
  if (nonWebp.length > 0) {
    throw new Error(
      `${directory} contains non-.webp files, which the upload refuses: ${nonWebp.join(", ")}`,
    );
  }
  if (files.length === 0) {
    throw new Error(
      `No staged sprites in ${directory}; stage them with \`pnpm run pipeline -- <path> --sprites\` (gaming PC) or pass --skip-sprites.`,
    );
  }
  return files;
};

const checkSprites = async (
  directory: string,
  comparison: DataComparison,
): Promise<SpriteCheck> => {
  const staged = await listStagedSprites(directory);
  const stagedSet = new Set(staged);
  const unstaged = expectedSprites(comparison).filter((file) => !stagedSet.has(file));
  const pending = await findPendingUploads(spriteTree(directory), r2UploadOptionsFromEnv());
  const unreachable = pending.filter((sprite) => sprite.status === "unreachable");
  if (unreachable.length > 0) {
    throw new Error(
      `Could not check ${String(unreachable.length)} sprite objects against production (for example ${unreachable[0]?.key ?? ""}); check the network & retry.`,
    );
  }
  return { kind: "checked", pending, staged: staged.length, unstaged };
};

export { checkSprites, SPRITE_KINDS, spriteKind };
export type { SpriteCheck };
