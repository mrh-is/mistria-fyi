import { isAbsolute, join, resolve } from "node:path";

import { CURRENT_GAME_VERSION } from "#game-version";
import { hasText } from "#lib/utils/has-text.ts";
import { R2_UPLOAD_REFERENCES } from "#scripts/lib/op-agent";
import { isInside } from "#scripts/lib/paths";
import type { CheckResult, Environment } from "#scripts/machine-doctor/check";
import { check } from "#scripts/machine-doctor/check";

const checkGameAssets = (machine: Environment): CheckResult => {
  const input = join(machine.root, "pipeline", "input");
  const versions = machine
    .list(input)
    .filter(
      (entry) =>
        /^v\d+\.\d+\.\d+$/u.test(entry) && machine.exists(join(input, entry, "assets", "fiddle")),
    )
    .toSorted((left, right) => left.localeCompare(right, "en", { numeric: true }));
  const wanted = `v${CURRENT_GAME_VERSION}`;
  const location = `pipeline/input/${wanted}/assets/fiddle`;
  const available = versions.length > 0 ? versions.join(", ") : "none";
  return versions.includes(wanted)
    ? check("game-assets", "Game assets", {
        detail: `${location} present; available releases: ${available}`,
        status: "ok",
      })
    : check("game-assets", "Game assets", {
        detail: `${location} is absent; available releases: ${available}`,
        fix: "Link pipeline/input to the local folder containing vX.Y.Z/assets; see “Local game files” in docs/game-version-update-protocol.md",
        status: "missing",
      });
};

/** What's wrong with the configured store folder, before asking pnpm, or `undefined`. */
const storeFolderProblem = (
  machine: Environment,
  configured: string | undefined,
): string | undefined => {
  if (!hasText(configured)) {
    // Version 11 of pnpm reads only pnpm_config_* variables, so the npm_config_* spelling is silently
    // ignored.
    return hasText(machine.env.npm_config_store_dir)
      ? "only the legacy npm_config_store_dir is set, which pnpm 11 ignores"
      : "pnpm_config_store_dir is unset; pnpm may create a repo-local .pnpm-store";
  }
  if (!isAbsolute(configured) || isInside(configured, machine.root)) {
    return `${configured} is not outside the repo`;
  }
  const database = join(configured, "v11", "index.db");
  const unwritable = [configured, ...(machine.exists(database) ? [database] : [])].find(
    (path) => !machine.writable(path),
  );
  return hasText(unwritable) ? `${unwritable} is not writable from this shell` : undefined;
};

/** The store pnpm resolves, & what's wrong with it, if anything. */
const resolvedStore = (
  machine: Environment,
  configured: string,
): { problem?: string; store: string } => {
  const effective = machine.run("pnpm", ["--dir", machine.root, "config", "get", "store-dir"]);
  const store = effective.stdout.trim();
  if (!effective.ok) {
    const [reason] = store.split("\n");
    return { problem: `pnpm could not report its store${reason ? `: ${reason}` : ""}`, store };
  }
  return resolve(store) === resolve(configured)
    ? { store }
    : { problem: `pnpm uses ${store}, not ${configured}`, store };
};

const checkPnpmStore = (machine: Environment): CheckResult | undefined => {
  if (!hasText(machine.env.CODEX_THREAD_ID) && !hasText(machine.env.CODEX_SANDBOX)) {
    return undefined;
  }
  const configured = machine.env.pnpm_config_store_dir;
  const folderProblem = storeFolderProblem(machine, configured);
  const { problem, store } =
    folderProblem === undefined
      ? resolvedStore(machine, configured ?? "")
      : { problem: folderProblem, store: "" };
  return problem === undefined
    ? check("pnpm-store", "pnpm store outside the repo", { detail: store, status: "ok" })
    : check("pnpm-store", "pnpm store outside the repo", {
        detail: problem,
        fix: "Set shell_environment_policy.set.pnpm_config_store_dir and sandbox_workspace_write.writable_roots in user-level ~/.codex/config.toml; see docs/machine-setup.md, Codex shells",
        status: "wrong",
      });
};

/** Checks that op-agent is available for local secret resolution. */
const checkOpAgent = (machine: Environment): CheckResult => {
  const result = machine.run("op-agent", ["--version"]);
  return result.ok
    ? check("op-agent", "1Password agent", { detail: "op-agent is available", status: "ok" })
    : check("op-agent", "1Password agent", {
        detail: "op-agent is not available",
        fix: "Install the dotfiles 1Password wrapper (docs/machine-setup.md)",
        status: "missing",
      });
};

/**
 * The R2 API token that `sprites:upload` & `fonts:upload` hand to Wrangler. Shell values take
 * precedence; otherwise the scripts read the 1Password references. The doctor checks presence
 * only, never prints or validates secret values.
 */
const checkR2Token = (machine: Environment): CheckResult => {
  const missing = Object.entries(R2_UPLOAD_REFERENCES).filter(
    ([name]) => !hasText(machine.env[name]),
  );
  if (missing.length === 0) {
    return check("r2-token", "R2 upload token", {
      detail: "R2_UPLOAD_TOKEN & CLOUDFLARE_ACCOUNT_ID are set",
      status: "ok",
    });
  }
  const unresolved = missing
    .filter(([, reference]) => !machine.run("op-agent", ["read", reference]).ok)
    .map(([name]) => name);
  if (unresolved.length > 0) {
    return check("r2-token", "R2 upload token", {
      detail: `${unresolved.join(" & ")} ${unresolved.length === 1 ? "is" : "are"} not set`,
      fix: "Install op-agent & add both values to “Mistria R2 upload token” (docs/machine-setup.md)",
      status: "manual",
    });
  }
  return check("r2-token", "R2 upload token", {
    detail: "R2_UPLOAD_TOKEN & CLOUDFLARE_ACCOUNT_ID are set",
    status: "ok",
  });
};

export { checkGameAssets, checkOpAgent, checkPnpmStore, checkR2Token };
