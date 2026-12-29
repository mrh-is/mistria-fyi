// Shared uploader for the R2 bucket behind assets.mistria.fyi (sprites & locale fonts). A Node
// module rather than Bash so the upload scripts run the same on Windows, where `bash` from
// `cmd.exe` can resolve to WSL (#727).
//
// Env read by `r2UploadOptionsFromEnv`: R2_BUCKET, ASSET_ORIGIN, PARALLEL, FORCE=1 (re-upload
// everything), DRY_RUN=1 (print what would be uploaded without running Wrangler), & whether
// R2_UPLOAD_TOKEN is set (a real upload refuses to start without it). The upload scripts first fill
// R2_UPLOAD_TOKEN & CLOUDFLARE_ACCOUNT_ID from 1Password (see `loadR2UploadSecrets`).
// Wrangler itself gets R2_UPLOAD_TOKEN as its CLOUDFLARE_API_TOKEN (see `wranglerEnv`).
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { hasText } from "#lib/utils/has-text.ts";
import { HTTP_NOT_FOUND } from "#lib/utils/http-status.ts";
import { MS_PER_SECOND } from "#lib/utils/units.ts";
import { R2_UPLOAD_REFERENCES, loadOpSecrets } from "#scripts/lib/op-agent";
import type { OpAgentRead } from "#scripts/lib/op-agent";
import { pnpmCommand } from "#scripts/lib/pnpm-command";

const DEFAULT_PARALLEL = 8;
const MAX_PUT_ATTEMPTS = 3;

/** Production asset origin; `src/lib/asset-origin.test.ts` keeps it in step with the app's. */
const DEFAULT_ASSET_ORIGIN = "https://assets.mistria.fyi";
const DEFAULT_BUCKET = "mistria-fyi-assets";
/** Right for versioned keys (locale fonts); keys overwritten in place pass a revalidating one. */
const IMMUTABLE_CACHE_CONTROL = "public, max-age=31536000, immutable";

/** How an upload decides a remote object is already current. */
type SkipMode =
  /** The public object's ETag equals the local file's MD5 (keys overwritten in place). */
  | "etag"
  /** The public object exists (keys that never change once uploaded). */
  | "exists";

interface R2UploadOptions {
  bucket: string;
  dryRun: boolean;
  force: boolean;
  /** Whether `R2_UPLOAD_TOKEN` is set; never its value. */
  hasUploadToken: boolean;
  origin: string;
  parallel: number;
}

interface R2UploadTree {
  cacheControl?: string;
  contentType: string;
  /** Directory whose files are uploaded, keyed by their path relative to it. */
  dir: string;
  /** File extension to upload, such as `.webp`. */
  extension: string;
  keyPrefix: string;
  skipMode: SkipMode;
}

/** The result of one `wrangler r2 object put`. */
interface WranglerResult {
  ok: boolean;
  output: string;
}

/** Side effects, injectable for tests. */
interface R2UploadIo {
  fetch: typeof fetch;
  log: (line: string) => void;
  logError: (line: string) => void;
  putObject: (args: string[]) => Promise<WranglerResult>;
  retryDelay: (attempt: number) => Promise<void>;
}

const r2UploadOptionsFromEnv = (env: NodeJS.ProcessEnv = process.env): R2UploadOptions => {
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

/** The repository root, so `pnpm exec` finds the workspace's Wrangler from any working directory. */
const REPO_ROOT = path.resolve(import.meta.dirname, "../..");

/** Fills upload credentials from 1Password. A nonempty shell value wins. */
const loadR2UploadSecrets = async (
  env: NodeJS.ProcessEnv = process.env,
  read?: OpAgentRead,
): Promise<void> => {
  await loadOpSecrets(R2_UPLOAD_REFERENCES, env, read);
};

/**
 * Wrangler's environment: `R2_UPLOAD_TOKEN` becomes its `CLOUDFLARE_API_TOKEN`, for this child
 * only. A separate name keeps the R2 token from replacing the read-only build-log token that
 * `cloudflare:logs` & cloud agents hold in `CLOUDFLARE_API_TOKEN` (docs/cloud-agent-environments.md).
 * Wrangler also loads `.env` & `.env.local` from the repository root, but a nonempty process value
 * wins over them, so the token set here always reaches it. Without `R2_UPLOAD_TOKEN`, the inherited
 * token is dropped, and `r2UploadTree` refuses to upload, so no upload reaches Wrangler without the
 * token. A `.env` that defines `CLOUDFLARE_API_TOKEN` would still apply to a direct call then; an
 * empty value can't block it, because Wrangler's `.env` loader treats an empty process value as
 * unset.
 */
const wranglerEnv = (env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv => {
  const { CLOUDFLARE_API_TOKEN: _inherited, ...rest } = env;
  return hasText(env.R2_UPLOAD_TOKEN)
    ? { ...rest, CLOUDFLARE_API_TOKEN: env.R2_UPLOAD_TOKEN }
    : rest;
};

/**
 * Runs the workspace's own Wrangler (a direct dependency, whose native
 * deps `allowBuilds` in pnpm-workspace.yaml already approves) through pnpm's own executable, so no
 * shell shim is involved. `pnpx` would install a separate copy that ignores that approval.
 */
const runWrangler = async (
  args: string[],
  env: NodeJS.ProcessEnv = wranglerEnv(),
): Promise<WranglerResult> => {
  const pnpm = pnpmCommand(["exec", "wrangler", ...args]);
  const { promise, resolve } = Promise.withResolvers<WranglerResult>();
  const child = spawn(pnpm.command, pnpm.args, {
    cwd: REPO_ROOT,
    env,
    shell: pnpm.shell,
    windowsHide: true,
  });
  let output = "";
  child.stdout.on("data", (chunk: Buffer) => {
    output += chunk.toString();
  });
  child.stderr.on("data", (chunk: Buffer) => {
    output += chunk.toString();
  });
  child.on("error", (error) => {
    resolve({ ok: false, output: `${output}${error.message}` });
  });
  child.on("close", (code) => {
    resolve({ ok: code === 0, output });
  });
  return promise;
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

/** How long one HEAD check may take before it counts as unreachable. */
const CHECK_TIMEOUT_MS = 30_000;

/**
 * How a local file compares with the public object: `current` (nothing to upload), `changed` (the
 * object exists but its ETag differs), `missing` (no such object), or `unreachable` (the check
 * itself failed, so the answer is unknown).
 */
type RemoteStatus = "changed" | "current" | "missing" | "unreachable";

/** The public object's response to a HEAD request, or `undefined` when nothing answered. */
const headObject = async (url: string, io: R2UploadIo): Promise<Response | undefined> => {
  try {
    // A unique query string misses the edge cache, which can hold a superseded copy of the bare URL
    // (one uploaded with the year-long immutable policy stays stale there long after a re-upload).
    return await io.fetch(`${url}?check=${randomUUID()}`, {
      method: "HEAD",
      signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
    });
  } catch {
    return undefined;
  }
};

const compareEtag = async (response: Response, file: string): Promise<RemoteStatus> => {
  const etag = response.headers.get("etag")?.replaceAll('"', "");
  if (!hasText(etag)) {
    return "unreachable";
  }
  const md5 = createHash("md5")
    .update(await readFile(file))
    .digest("hex");
  return etag === md5 ? "current" : "changed";
};

interface RemoteCheckContext {
  io: R2UploadIo;
  skipMode: SkipMode;
}

const remoteStatus = async (
  url: string,
  file: string,
  { skipMode, io }: RemoteCheckContext,
): Promise<RemoteStatus> => {
  const response = await headObject(url, io);
  // Only a 404 proves the object is absent; a 403, 429, or 5xx says nothing about it.
  if (response?.status === HTTP_NOT_FOUND) {
    return "missing";
  }
  if (response?.ok !== true) {
    return "unreachable";
  }
  return skipMode === "exists" ? "current" : compareEtag(response, file);
};

/** An unreachable check counts as not current, so an upload still happens. */
const isCurrent = async (
  url: string,
  file: string,
  { skipMode, io }: RemoteCheckContext,
): Promise<boolean> => (await remoteStatus(url, file, { io, skipMode })) === "current";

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
  key: string;
  status: Exclude<RemoteStatus, "current">;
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
const putWithRetries = async (args: string[], io: R2UploadIo): Promise<WranglerResult> => {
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
  io: R2UploadIo;
  options: R2UploadOptions;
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
  failed: number;
  total: number;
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
  loadR2UploadSecrets,
  r2UploadOptionsFromEnv,
  r2UploadTree,
  runWrangler,
  wranglerEnv,
};
export type {
  PendingUpload,
  R2UploadIo,
  R2UploadOptions,
  R2UploadTree,
  RemoteStatus,
  SkipMode,
  WranglerResult,
};
