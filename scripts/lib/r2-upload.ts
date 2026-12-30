// Shared uploader for the R2 bucket behind assets.mistria.fyi (sprites & locale fonts). A Node
// module rather than Bash so the upload scripts run the same on Windows, where `bash` from
// `cmd.exe` can resolve to WSL (#727).
//
// Env read by `r2UploadOptionsFromEnv`: R2_BUCKET, ASSET_ORIGIN, PARALLEL, FORCE=1 (re-upload
// everything), DRY_RUN=1 (print what would be uploaded without running Wrangler), & whether
// R2_UPLOAD_TOKEN is set (a real upload refuses to start without it). The upload scripts first fill
// R2_UPLOAD_TOKEN & CLOUDFLARE_ACCOUNT_ID from 1Password (see `loadR2UploadSecrets`).
// Wrangler itself gets R2_UPLOAD_TOKEN as its CLOUDFLARE_API_TOKEN (see `wranglerEnv`).

import { readdir } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { MS_PER_SECOND } from "#lib/utils/units.ts";
import type { R2UploadIo, RemoteStatus, SkipMode } from "#scripts/lib/r2-upload/remote-status";
import { isCurrent, remoteStatus } from "#scripts/lib/r2-upload/remote-status";
import { runWrangler } from "#scripts/lib/r2-upload/wrangler";
import type { WranglerResult } from "#scripts/lib/r2-upload/wrangler";

const DEFAULT_PARALLEL = 8;

const MAX_PUT_ATTEMPTS = 3;

/** Production asset origin; `src/lib/asset-origin.test.ts` keeps it in step with the app's. */
const DEFAULT_ASSET_ORIGIN = "https://assets.mistria.fyi";

const DEFAULT_BUCKET = "mistria-fyi-assets";

/** Right for versioned keys (locale fonts); keys overwritten in place pass a revalidating one. */
const IMMUTABLE_CACHE_CONTROL = "public, max-age=31536000, immutable";

interface R2UploadOptions {
  readonly bucket: string;
  readonly dryRun: boolean;
  readonly force: boolean;
  /** Whether `R2_UPLOAD_TOKEN` is set; never its value. */
  readonly hasUploadToken: boolean;
  readonly origin: string;
  readonly parallel: number;
}

interface R2UploadTree {
  readonly cacheControl?: string;
  readonly contentType: string;
  /** Directory whose files are uploaded, keyed by their path relative to it. */
  readonly dir: string;
  /** File extension to upload, such as `.webp`. */
  readonly extension: string;
  readonly keyPrefix: string;
  readonly skipMode: SkipMode;
}

const r2UploadOptionsFromEnv = (
  env: Readonly<NodeJS.ProcessEnv> = process.env,
): R2UploadOptions => {
  const parallel = Number(env.PARALLEL ?? DEFAULT_PARALLEL);
  return {
    bucket: env.R2_BUCKET ?? DEFAULT_BUCKET,
    dryRun: env.DRY_RUN === "1",
    force: env.FORCE === "1",
    hasUploadToken: Boolean(env.R2_UPLOAD_TOKEN),
    origin: env.ASSET_ORIGIN ?? DEFAULT_ASSET_ORIGIN,
    parallel: Number.isInteger(parallel) && parallel > 0 ? parallel : DEFAULT_PARALLEL,
  };
};

/** Lists every file under `dir`, as sorted `/`-separated paths relative to it. */
const listFiles = async (dir: string): Promise<string[]> => {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) =>
      path.relative(dir, path.join(entry.parentPath, entry.name)).replaceAll("\\", "/"),
    )
    .toSorted();
};

const defaultIo: R2UploadIo = {
  fetch: (input, init) => fetch(input, init),
  log: (line) => {
    console.log(line);
  },
  logError: (line) => {
    console.error(line);
  },
  putObject: runWrangler,
  retryDelay: (attempt) => sleep(attempt * MS_PER_SECOND),
};

/** Runs `task` on each of `files`, at most `parallel` at a time. */
const forEachPooled = async (
  files: readonly string[],
  parallel: number,
  task: (file: string) => Promise<void>,
): Promise<void> => {
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < files.length) {
      const file = files[next];
      next += 1;
      // oxlint-disable-next-line eslint/no-await-in-loop -- each worker handles one file at a time; the pool bounds concurrency
      await task(file);
    }
  };
  await Promise.all(Array.from({ length: Math.min(parallel, files.length) }, worker));
};

/** A file whose public object is absent, differs, or could not be checked. */
interface PendingUpload {
  readonly key: string;
  readonly status: Exclude<RemoteStatus, "current">;
}

/**
 * What an upload of `tree` would send, without sending it: every file whose public object is not
 * current, in sorted key order. The same check `r2UploadTree` makes before each put, so a dry run &
 * this agree.
 */
const findPendingUploads = async (
  tree: R2UploadTree,
  options: R2UploadOptions,
  io: R2UploadIo = defaultIo,
): Promise<PendingUpload[]> => {
  const allFiles = await listFiles(tree.dir);
  const files = allFiles.filter((file) => file.endsWith(tree.extension));
  const pending: PendingUpload[] = [];
  await forEachPooled(files, options.parallel, async (file) => {
    const key = `${tree.keyPrefix}${file}`;
    const status = await remoteStatus(`${options.origin}/${key}`, path.join(tree.dir, file), {
      io,
      skipMode: tree.skipMode,
    });
    if (status !== "current") {
      pending.push({ key, status });
    }
  });
  return pending.toSorted((left, right) => {
    if (left.key < right.key) {
      return -1;
    }
    return left.key > right.key ? 1 : 0;
  });
};

/** Puts one object. Wrangler occasionally fails with a transient "fetch failed", so it retries. */
const putWithRetries = async (args: readonly string[], io: R2UploadIo): Promise<WranglerResult> => {
  let result: WranglerResult = { ok: false, output: "" };
  for (let attempt = 1; attempt <= MAX_PUT_ATTEMPTS && !result.ok; attempt += 1) {
    if (attempt > 1) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- back off between sequential retries
      await io.retryDelay(attempt - 1);
    }
    // oxlint-disable-next-line eslint/no-await-in-loop -- each retry waits for the previous attempt
    result = await io.putObject(args);
  }
  return result;
};

const putArgs = (object: string, file: string, tree: R2UploadTree): string[] => [
  "r2",
  "object",
  "put",
  object,
  "--remote",
  "--file",
  file,
  "--content-type",
  tree.contentType,
  "--cache-control",
  tree.cacheControl ?? IMMUTABLE_CACHE_CONTROL,
];

interface UploadContext {
  readonly io: R2UploadIo;
  readonly options: R2UploadOptions;
}

const uploadOne = async (
  relativePath: string,
  tree: R2UploadTree,
  { options, io }: UploadContext,
): Promise<boolean> => {
  const key = `${tree.keyPrefix}${relativePath}`;
  const file = path.join(tree.dir, relativePath);
  const skipped =
    !options.force &&
    (await isCurrent(`${options.origin}/${key}`, file, { io, skipMode: tree.skipMode }));
  if (skipped || options.dryRun) {
    io.log(`${skipped ? "skip" : "would put"} ${key}`);
    return true;
  }
  const result = await putWithRetries(putArgs(`${options.bucket}/${key}`, file, tree), io);
  logPut(key, result, io);
  return result.ok;
};

const logPut = (key: string, { ok, output }: WranglerResult, io: R2UploadIo): void => {
  if (ok) {
    io.log(`put  ${key}`);
    return;
  }
  io.logError(`FAILED ${key}`);
  for (const line of output.trimEnd().split(/\r?\n/u)) {
    io.logError(`  wrangler: ${line}`);
  }
};

interface UploadTotals {
  readonly failed: number;
  readonly total: number;
}

const logTree = ({ total, failed }: UploadTotals, bucket: string, io: R2UploadIo): void => {
  if (failed > 0) {
    io.logError("Some uploads failed; rerun to retry them.");
  } else {
    io.log(`Done: ${total} objects staged for ${bucket}`);
  }
};

/**
 * Uploads every `tree.extension` file under `tree.dir`, keyed as `keyPrefix` + its relative path,
 * up to `options.parallel` at a time. Resolves to whether every upload succeeded; a real upload
 * without `R2_UPLOAD_TOKEN` fails before checking or putting anything.
 */
const r2UploadTree = async (
  tree: R2UploadTree,
  options: R2UploadOptions,
  io: R2UploadIo = defaultIo,
): Promise<boolean> => {
  // Without the token, Wrangler would fall back to an account-wide stored login (#115).
  if (!options.dryRun && !options.hasUploadToken) {
    io.logError(
      "R2_UPLOAD_TOKEN is not set in the environment or 1Password; uploads never fall back to wrangler login. Set it up per docs/machine-setup.md (R2 upload token), or preview with DRY_RUN=1.",
    );
    return false;
  }
  const allFiles = await listFiles(tree.dir);
  const files = allFiles.filter((file) => file.endsWith(tree.extension));
  const failed: string[] = [];
  await forEachPooled(files, options.parallel, async (file) => {
    if (!(await uploadOne(file, tree, { io, options }))) {
      failed.push(file);
    }
  });
  logTree({ failed: failed.length, total: files.length }, options.bucket, io);
  return failed.length === 0;
};

export {
  DEFAULT_ASSET_ORIGIN,
  DEFAULT_BUCKET,
  findPendingUploads,
  IMMUTABLE_CACHE_CONTROL,
  listFiles,
  r2UploadOptionsFromEnv,
  r2UploadTree,
};
export type { PendingUpload, R2UploadOptions, R2UploadTree };
