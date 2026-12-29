import { spawn } from "node:child_process";
import path from "node:path";

import { hasText } from "#lib/utils/has-text.ts";
import type { Mutable } from "#lib/utils/mutable.js";
import type { OpAgentRead } from "#scripts/lib/op-agent";
import { R2_UPLOAD_REFERENCES, loadOpSecrets } from "#scripts/lib/op-agent";
import { pnpmCommand } from "#scripts/lib/pnpm-command";

/** The result of one `wrangler r2 object put`. */
interface WranglerResult {
  readonly ok: boolean;
  readonly output: string;
}

/** The repository root, so `pnpm exec` finds the workspace's Wrangler from any working directory. */
const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");

/** Fills upload credentials from 1Password. A nonempty shell value wins. */
const loadR2UploadSecrets = async (
  env: Mutable<NodeJS.ProcessEnv> = process.env,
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
const wranglerEnv = (env: Readonly<NodeJS.ProcessEnv> = process.env): NodeJS.ProcessEnv => {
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
  args: readonly string[],
  env: Readonly<NodeJS.ProcessEnv> = wranglerEnv(),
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

export { loadR2UploadSecrets, runWrangler, wranglerEnv };
export type { WranglerResult };
