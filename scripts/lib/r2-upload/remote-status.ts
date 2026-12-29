import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";

import { hasText } from "#lib/utils/has-text.ts";
import { HTTP_NOT_FOUND } from "#lib/utils/http-status.ts";
import type { WranglerResult } from "#scripts/lib/r2-upload/wrangler";

/** How an upload decides a remote object is already current. */
type SkipMode =
  /** The public object's ETag equals the local file's MD5 (keys overwritten in place). */
  | "etag"
  /** The public object exists (keys that never change once uploaded). */
  | "exists";

/** Side effects, injectable for tests. */
interface R2UploadIo {
  readonly fetch: typeof fetch;
  readonly log: (line: string) => void;
  readonly logError: (line: string) => void;
  readonly putObject: (args: readonly string[]) => Promise<WranglerResult>;
  readonly retryDelay: (attempt: number) => Promise<void>;
}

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
  readonly io: R2UploadIo;
  readonly skipMode: SkipMode;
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

export { isCurrent, remoteStatus };
export type { R2UploadIo, RemoteStatus, SkipMode };
