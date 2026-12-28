# Machine setup

tl;dr: install the tools below, run `node scripts/machine-doctor.ts` until it is clean, then run the
interactive logins yourself. A fresh macOS or Windows machine that follows this document reaches a
passing `pnpm run verify`. Linux works with the same steps; use your package manager.

The doctor is the diagnostic for this document. It reports each prerequisite as present, missing, or
the wrong version, prints the exact fix, & changes nothing. It never installs, configures, or
authenticates, and it never prints or validates credentials; the logins & tokens below are yours to
set up. Re-run it any time a machine misbehaves. Always run it with `node`, never through pnpm:
`pnpm run` installs or verifies dependencies first and runs scripts on the `devEngines` runtime from
`package.json`, which hides the Node version agent shells actually use.

The doctor groups its checks into sections by work area. `core` covers "Required for every
contributor" & always runs; the others match "Needed for specific work": `browser` (Playwright
browsers), `pipeline` (game assets), & `release` (the R2 upload token). With no flag it checks every
section; `--for` checks core plus the named ones, lists the rest as skipped, & leaves skipped
sections out of the exit status. An unknown section name exits 2 with the valid names.

```bash
node scripts/machine-doctor.ts                         # every section
node scripts/machine-doctor.ts --for core              # UI work, no game files
node scripts/machine-doctor.ts --for browser,pipeline  # core, browser tests, & pipeline
```

Agents may initialize an isolated harness-created worktree with `node scripts/setup-worktree.ts`
when dependencies or included links are absent; this standard setup is preauthorized, including
after a missing-dependency preflight failure. Other local tooling failures, including failure of
setup itself, require agents to stop & report them; see “Tooling failures” in
[AGENTS.md](../AGENTS.md). A human or the user directs the repair, then the agent resumes.

## Required for every contributor

1. **Git** (`brew install git`, `winget install Git.Git`). On Windows, also run
   `git config --global core.longpaths true`, or worktrees with deep `node_modules` paths fail.
2. **Node** within `engines.node` in `package.json` (currently `>=24.15.0 <27.0.0`). Install a
   versioned package, because the unversioned ones track Node's newest major, which can fall outside
   `engines`: `brew install node@24 && brew link --force node@24` on macOS (the versioned formula is
   keg-only; run `brew unlink node` first if Homebrew's newer `node` is linked), or
   `winget install OpenJS.NodeJS.LTS` on Windows. You don't need `.node-version`'s exact release or
   a version manager: `devEngines.runtime` makes `pnpm install` download that release, and every
   `pnpm run` & `pnpm exec` uses it. Your system `node` only runs the doctor & Claude's hooks, and
   repository scripts started with bare `node` refuse to run on another release (use `pnpm run` or
   `pnpm exec node` instead).
3. **pnpm**, at the major version in `packageManager` in `package.json` (currently 11). Its launcher
   then downloads the exact pinned release. Install the major explicitly, because the default
   packages track pnpm's newest major: `brew install pnpm@11 && brew link --force pnpm@11` on macOS
   (the versioned formula is keg-only, and plain `brew install pnpm` installs pnpm 12), or elsewhere
   pnpm's standalone installer with `PNPM_VERSION` set to the pinned release. An installed pnpm of
   another major can switch with `pnpm self-update 11`. Corepack is not an option, because Node 25
   and later no longer bundle it. On Windows PowerShell, use `pnpm.cmd` if the execution policy
   blocks `pnpm.ps1`. See the pnpm launcher note in
   [development-workflow.md](development-workflow.md#1-local-setup-requirements).
4. **ShellCheck**, because `pnpm run lint` runs it (`brew install shellcheck`,
   `winget install koalaman.shellcheck`).
5. **GitHub CLI** (`brew install gh`, `winget install GitHub.cli`), then run `gh auth login` and
   choose HTTPS. The remote stays HTTPS; do not switch it to SSH.
6. **Dependencies**: `pnpm install --frozen-lockfile`, or `node scripts/setup-worktree.ts` inside a
   worktree. Every other `pnpm run` or `pnpm exec` command fails with
   `ERR_PNPM_VERIFY_DEPS_BEFORE_RUN` until dependencies match the lockfile, rather than installing
   them implicitly. The install also links the pinned Node at `node_modules/.bin/node`, which the
   committed VS Code settings point the Vitest extension at; Windows needs a local override (see
   [test file placement](development-workflow.md#test-file-placement)). Configure
   [Git hooks](#git-hooks) once per clone to enable the pre-commit check.
7. **Commit signing** (maintainer machine): a local SSH key with `gpg.format = ssh` &
   `gpg.ssh.program = ssh-keygen`, per [git identity](agent-workflow.md#git-identity). The doctor
   lists this as a todo, never a failure, because cloud sandboxes legitimately skip it. If
   `tag.gpgsign` is on, every `git tag` becomes a signed annotated tag that needs a message, so
   scripts & tests that create tags pass `-c tag.gpgsign=false`; the doctor flags `tag.gpgsign`
   without a signing key as wrong.

## Needed for specific work

Each item names the doctor section that checks it.

1. **Playwright browsers** (`browser`) for the accessibility & PWA suites, which only CI installs by
   default: `pnpm exec playwright install chromium`, which includes the headless shell that headless
   runs launch. The suites use Chromium only. The doctor checks the exact revisions the installed
   Playwright expects. For an ad-hoc Firefox check (`pnpm exec playwright install firefox`), launch
   it with `launchFirefox()` from `scripts/lib/playwright-firefox.ts`, not `firefox.launch()`. On
   macOS, Firefox otherwise reads `~/Library/Application Support/Firefox`, which macOS denies to
   processes without Full Disk Access, and it exits with “Could not find profile folder” (#287).
2. **Game assets** (`pipeline`) for pipeline work: place or link them at `pipeline/input/` (see
   [game-version-update-protocol.md](game-version-update-protocol.md)). `pnpm run game-assets:share`
   copies them to the maintainer's shared drive.
3. **1Password agent** (`release`) for maintainer-only upload, feedback, & wiki credentials. Install
   the dotfiles `op-agent` wrapper & store repo credentials in the `Agent secrets` vault.
   `.dev.vars.op` is a checked-in reference template; it contains `op://` paths, not secret values.
   The wiki login stays in 1Password for manual use; no repository script currently reads it. Delete
   `.env.r2-upload`, `.env.wiki`, & `.dev.vars` from the main checkout; those are legacy plaintext
   files. `.dev.vars` is regenerated only while `pnpm run dev:feedback` runs, then deleted when it
   exits, including when you stop it with Ctrl+C.
4. **R2 upload token** (`release`) for `sprites:upload` & `fonts:upload`, which run Wrangler against
   the `mistria-fyi-assets` bucket. The upload scripts hand `R2_UPLOAD_TOKEN` to Wrangler as its
   `CLOUDFLARE_API_TOKEN`, for that child process only, so no `wrangler login` is needed. The
   separate name keeps the R2 token from replacing the read-only build-log token that
   `cloudflare:logs` & cloud agents read from `CLOUDFLARE_API_TOKEN`
   ([cloud-agent-environments.md](cloud-agent-environments.md)). The maintainer creates the token
   once per machine:
   1. In the Cloudflare dashboard, open **R2 → Manage API tokens → Create API token**.
   2. Choose **Admin Read & Write**. Cloudflare documents the bucket-scoped **Object Read & Write**
      permission as S3-API only, and Wrangler uses the Cloudflare API, so an object token is not
      expected to work (#115 tracks a test). That permission covers every bucket in the account,
      deletion included, so narrow the token where the form allows: set a **TTL** (for example 90
      days) and, if your upload machine has a stable IP, restrict **Client IP Address Filtering** to
      it.
   3. Copy the **Token value**; the S3 access key pair it also shows isn't used. Copy the account ID
      from the R2 overview.
   4. Store the token & account ID in the 1Password vault `Agent secrets`, in the item
      `Mistria R2 upload token`. Use `credential` for the token & `account id` for the account ID.
      The upload scripts resolve both values directly through `R2_UPLOAD_REFERENCES`; no plaintext
      env file is needed. A nonempty shell variable of the same name wins. Agents can run the
      uploads in the [game version update](game-version-update-protocol.md) without a dedicated
      shell; each upload still asks for permission.

   5. Run `pnpm run r2:check`. It puts & deletes a probe object in the bucket, which proves the
      token can write; a real upload doesn't, because it skips every object that is already current
      and so may never call Wrangler. Without `R2_UPLOAD_TOKEN`, a real upload refuses to start
      rather than falling back to a stored `wrangler login`; a `DRY_RUN=1` preview still works.

   The doctor never reads or prints the secret values. It checks `op-agent`, the R2 references, &
   the account ID. A token has no interactive step, so it can be revoked & replaced in 1Password at
   any time. Never run `pnpx wrangler`.

## Codex shells

Codex shells use the machine’s shared global pnpm store, with pnpm’s home writable in the sandbox.
Run `pnpm store path` outside the sandbox to find the store; if it ends in a version directory such
as `v11`, use its parent for `pnpm_config_store_dir`. Use `PNPM_HOME` for the writable root
(`~/Library/pnpm` on macOS), covering both `store/` & `package-manager-store/`. Add these settings
to the user-level `~/.codex/config.toml`, replacing `<user>` with your username:

```toml
[shell_environment_policy.set]
pnpm_config_store_dir = "/Users/<user>/Library/pnpm/store"

[sandbox_workspace_write]
writable_roots = ["/Users/<user>/Library/pnpm"]
```

These paths belong in the user config because they differ per machine; Codex merges them with the
project’s `[sandbox_workspace_write] network_access = true`. pnpm’s version manager opens the
store’s `v11/index.db` on every command, including `pnpm --version`, so read access alone fails with
“unable to open database file”. Keep one shared store across agents, shells, & worktrees; request
sandbox access when needed instead of selecting a separate store.

pnpm 11 ignores the legacy `npm_config_store_dir` spelling. In a Codex shell, the doctor fails when
the variable is unset, legacy-only, relative, inside the repository, different from the store pnpm
reports, or the store directory or existing `v11/index.db` is unwritable from that shell.

Git metadata has a separate sandbox boundary from checkout files, including in desktop-created
worktrees. See [Codex Git sandbox](codex-git-sandbox.md) before changing writable roots or
diagnosing an “index.lock” denial. Command allowlists do not grant filesystem access, & restarting
Codex with unchanged settings does not remove that protection.

### Chromium on macOS

In a macOS Codex desktop worktree, Playwright can find the pinned Chromium but fail during
`chromium.launch()`. When Chromium tries to register its process-specific
`org.chromium.Chromium.MachPortRendezvousServer.<pid>` Mach service, Codex’s Seatbelt policy can
deny `bootstrap_check_in` with `Permission denied (1100)`. Chromium exits with SIGTRAP before it
loads a page. Codex owns this policy, and its documented project settings offer no Mach service
registration permission. See the
[Codex sandbox docs](https://developers.openai.com/codex/concepts/sandboxing) and the
[upstream Chromium report](https://github.com/openai/codex/issues/21292).

Run `node scripts/machine-doctor.ts --for browser` to confirm the pinned browser is installed. Then
reproduce the launch failure from the workspace root in a default Codex shell:

```sh
pnpm exec node --input-type=module - <<'JS'
import { chromium } from "@playwright/test";
const browser = await chromium.launch();
await browser.close();
JS
```

If the doctor passes & the launch shows this exact error, request one-time sandbox approval for the
specific Playwright command you need. In the Codex shell tool, use `require_escalated` for that
call. Keep the session on its normal sandbox profile & use the installed Chromium with its usual
launch options.

## Git hooks

Configure the repository's pre-commit hook once per clone from the main checkout:

```sh
git config --local core.hooksPath .husky/_
```

Skip this step if `git config --get core.hooksPath` already prints `.husky/_` or an absolute path to
the main checkout's `.husky/_`. An absolute path uses the main checkout's generated hooks for every
worktree. The relative path uses each worktree's own generated hooks. If the clone uses a custom
hooks path, keep that configuration and arrange for its pre-commit hook to run
`pnpm exec lint-staged`. The setting is shared by linked worktrees. The command needs an approved
Git metadata write when run from a restricted Codex shell. Routine `prepare` only generates hook
files inside the checkout. The machine doctor reports an unset hook path as a manual setup step.

## Verify the result

1. `node scripts/machine-doctor.ts --for <the sections you need>` exits 0; for example, `--for core`
   on a machine that never runs the pipeline.
2. `pnpm run verify` passes.

If a step fails, the doctor's output names the prerequisite; fix it there, not by working around the
failing command.
