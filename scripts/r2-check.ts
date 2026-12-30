// Confirms the R2 upload token can write the asset bucket: puts a small probe object under tmp/,
// then deletes it. A real upload doesn't prove this, because it skips every object that is already
// current and so may never call Wrangler. Reads the token like the upload scripts do, from the
// environment or 1Password, and never prints it.
//
//   pnpm run r2:check   (R2_BUCKET overrides the bucket)
import "#scripts/lib/require-pinned-node";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { r2UploadOptionsFromEnv } from "#scripts/lib/r2-upload";
import { loadR2UploadSecrets, runWrangler } from "#scripts/lib/r2-upload/wrangler";
import type { WranglerResult } from "#scripts/lib/r2-upload/wrangler";

type Run = (args: readonly string[]) => Promise<WranglerResult>;

/** Puts & deletes the probe object. Returns what went wrong, or `undefined` when both worked. */
const probe = async (run: Run, target: string, file: string): Promise<string | undefined> => {
  await writeFile(file, "probe\n");
  const put = await run(["r2", "object", "put", target, "--remote", "--file", file]);
  // Delete even after a failed put, which may have written the object before failing.
  const removed = await run(["r2", "object", "delete", target, "--remote"]);
  if (!put.ok) {
    const cleanup = removed.ok ? "" : `\nIf ${target} exists, remove it by hand.`;
    return `Could not put ${target}:\n${put.output}${cleanup}`;
  }
  return removed.ok
    ? undefined
    : `Put ${target} but could not delete it; remove it by hand:\n${removed.output}`;
};

/** Probes the bucket & logs the outcome. Returns whether the token can write to it. */
const probeBucket = async (run: Run, bucket: string): Promise<boolean> => {
  const dir = await mkdtemp(path.join(tmpdir(), "r2-check-"));
  try {
    const target = `${bucket}/tmp/r2-check-${randomUUID()}.txt`;
    const problem = await probe(run, target, path.join(dir, "probe.txt"));
    if (problem === undefined) {
      console.log(`The R2 upload token can write ${bucket}.`);
    } else {
      console.error(problem);
    }
    return problem === undefined;
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
};

const checkR2Upload = async (run: Run = runWrangler): Promise<number> => {
  const { bucket, hasUploadToken } = r2UploadOptionsFromEnv();
  if (!hasUploadToken) {
    console.error(
      "R2_UPLOAD_TOKEN is not set in the environment or 1Password. Set it up per docs/machine-setup.md (R2 upload token).",
    );
    return 1;
  }
  return (await probeBucket(run, bucket)) ? 0 : 1;
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  await loadR2UploadSecrets();
  process.exitCode = await checkR2Upload();
}

export { checkR2Upload };
