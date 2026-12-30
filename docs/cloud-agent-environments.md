# Cloud agent environments

Claude Code cloud and Codex cloud use fresh Linux checkouts that do not inherit local tools or
credentials. Configure both environments to install dependencies on a supported Node version, and
grant only read access to Workers build logs.

Cloud checkouts do not inherit local `op-agent` credentials or plaintext secret env files. Run only
the repository commands supported by the cloud environment; upload, feedback-secret generation, &
wiki commands are maintainer-only local workflows. Configure the build-log token separately through
the environment-specific credential settings below. Do not copy R2, wiki, Turnstile, or feedback
secrets into the cloud setup script.

Both environments run `.node-version`’s exact release for everything started through pnpm.
`package.json`’s `devEngines.runtime` makes `pnpm install` download that release into the pnpm store
and link it into `node_modules`, so `pnpm run` and `pnpm exec` use it regardless of the image’s
Node. The environments differ only in the shell’s bare `node`:

- **Claude Code cloud** ships Node 22.22.0, below the dependency floor of 24.15. Its setup script
  also installs `.node-version`’s release on `PATH`, so bare `node` (including Claude’s hooks)
  matches.
- **Codex cloud** ships Node 24 (24.19 as of October 2026). Its agent phase can write only under
  `/workspace` and temporary directories, and its home directory doesn’t persist from setup, so
  nothing can replace the shell’s `node`. The pnpm-managed runtime lives in the `/workspace` store
  and `node_modules`, so it survives into the agent phase. Bare `node` stays on the image’s release,
  so a repository script started with it (`node scripts/verify.ts`) exits with a message to use
  `pnpm run` or `pnpm exec node` instead.

Revisit `.node-version` when both images ship a newer LTS line; Node 24 reaches end of life in
April 2028.

The checked-in Claude setup script downloads Node from `nodejs.org`, verifies its published SHA-256
checksum, adds it to `PATH` in the Bash startup files, and runs `pnpm install --frozen-lockfile`.
The frozen install runs the repository’s `prepare` lifecycle, including UI message compilation and
SvelteKit sync.

## Cloudflare credential

Create one read-only token for cloud diagnostics. It has to be a **user** token: Workers Builds
answers an account-owned token with `Invalid token`.

1. Open the Cloudflare dashboard and go to **My Profile → API Tokens**.
2. Select **Create token → Create custom token**.
3. Name it `Mistria cloud agent build logs`.
4. Add **Account → Workers Builds Configuration → Read**. Do not grant **Edit**.
5. Limit the token’s account resources to the account that owns the `mistria-fyi` Worker.
6. Leave client-IP filtering unset because hosted-agent egress addresses can change. Add a TTL only
   if rotating the token at expiry is acceptable.
7. Create the token, copy its value once, and store it in a password manager until both environments
   are configured.
8. Copy the account ID from the account’s Cloudflare overview. This ID is not secret.

Cloudflare’s [API reference](https://developers.cloudflare.com/api/resources/workers_builds/) lists
read access as enough for build logs, though its Workers Builds guide asks for **Edit** because it
also covers changing settings. The project helper fetches one build’s log:

```sh
pnpm run cloudflare:logs -- <build-uuid>
```

The build UUID is the “Build ID” that the build’s GitHub check shows under “Details”. Cloudflare
keeps build logs for 90 days.

## Claude Code cloud

These steps follow Anthropic’s
[cloud environment configuration](https://code.claude.com/docs/en/cloud-environments). API
credentials are available on Pro and Max plans; see the fallback below for plans where the control
is absent.

1. Open [Claude Code on the web](https://claude.ai/code), then select the cloud icon and current
   environment name above the prompt.
2. Select **Add cloud environment**, or hover over the existing environment and select its settings
   icon.
3. Name the environment `Mistria Field Guide`.
4. Set **Network access** to **Custom**, enable **Also include default list of common package
   managers**, and add `api.cloudflare.com` as an allowed domain. The default list already includes
   `nodejs.org` and `registry.npmjs.org` for setup.
5. Add this non-secret environment variable, replacing the placeholder:

   ```dotenv
   CLOUDFLARE_ACCOUNT_ID=your-account-id
   ```

6. Set the setup script to:

   ```sh
   bash mistria-fyi/scripts/setup-cloud-agent.sh
   ```

   Claude runs the setup script from the parent of the repository checkout (`/home/user`), not from
   the checkout itself, so the path must include the `mistria-fyi/` directory. The script resolves
   the repository root from its own location, so it works from any working directory.

7. Save the environment. Reopen its settings, find **API credentials**, and select **Add
   credential**.
8. Name the credential `Cloudflare build logs`, set **Allowed websites** to `api.cloudflare.com`,
   retain the `Authorization` header with the `Bearer` prefix, paste the read-only token as its
   value, and select **Connect**.
9. Start a new cloud session in this environment. Existing sessions do not receive environment
   edits.

The setup script runs before Claude Code starts, but Claude’s Bash tool doesn’t pick up the `PATH`
line the script adds to the Bash startup files; without help, the agent’s shell resolves the image’s
`/opt/node22/bin/node`. A SessionStart hook in `.claude/settings.json` runs
`scripts/claude-session-env.sh`, which prepends the repository-managed Node directory to `PATH`
through `$CLAUDE_ENV_FILE` so every Bash call in the session uses it. The hook exits unless
`CLAUDE_CODE_REMOTE` is `true`, so local sessions keep their own Node. A cached environment skips
the setup script, so when the cached Node doesn’t match `.node-version`, the hook reruns the setup
script before exporting `PATH`.

No hook refreshes dependencies on its own, apart from that setup rerun. If a cached environment’s
dependencies are stale for the branch, `pnpm run` & `pnpm exec` fail with
`ERR_PNPM_VERIFY_DEPS_BEFORE_RUN`; the agent runs `pnpm install --frozen-lockfile`, which is
preauthorized. Cloud sessions don’t run `scripts/setup-worktree.ts`: each is a plain checkout, not a
linked worktree.

A setup script that exits with `scripts/setup-cloud-agent.sh: No such file or directory` is using
the checkout-relative path; add the `mistria-fyi/` prefix. Claude does not cache a setup that exits
unsuccessfully, so no cache reset is required after fixing it. If an older successful setup is
cached, editing and saving the setup script invalidates that cache.

On Team and Enterprise plans, or whenever **API credentials** is unavailable, the only direct
fallback is adding `CLOUDFLARE_API_TOKEN=...` under **Environment variables**. Anyone who can use
the environment and any command running in the session can read that value. Use only the read-only
build-log token, and prefer a personal environment over an organization-shared environment.

Claude’s GitHub proxy supplies authenticated `git` and `gh` access for the repository attached to
the session. No separate GitHub token belongs in the setup script or environment variables.

## Codex cloud

These steps follow OpenAI’s
[cloud environment configuration](https://learn.chatgpt.com/docs/environments/cloud-environment).

1. Open [Codex environment settings](https://chatgpt.com/codex/settings/environments), then create
   or edit the environment attached to this repository.
2. Name the environment `Mistria Field Guide`.
3. Leave the image’s Node preinstalled (24.19 as of October 2026). Don’t install another runtime
   yourself: the install script’s `pnpm install` downloads `.node-version`’s release into the
   `/workspace` store during setup, while setup still has internet access. See the explanation at
   the top of this page.
4. Add these environment variables, replacing both placeholders:

   ```dotenv
   CLOUDFLARE_ACCOUNT_ID=your-account-id
   CLOUDFLARE_API_TOKEN=your-build-log-token
   ```

5. Set the install script to:

   ```sh
   pnpm install --frozen-lockfile
   ```

   Don’t use `scripts/setup-cloud-agent.sh`; it writes to the home directory, which is read-only
   during Codex’s agent phase. If the image lacks `shellcheck`, prepend
   `apt-get install --yes shellcheck &&` so `pnpm run lint` can check shell scripts.

   Keep pnpm’s store and metadata cache writable during both setup and the agent phase by adding
   these non-secret **Environment variables** to this Codex cloud environment:

   ```dotenv
   pnpm_config_store_dir=/workspace/.pnpm-store
   pnpm_config_cache_dir=/workspace/.pnpm-store/cache
   ```

   pnpm 11 reads these `pnpm_config_*` variables for every install, including a rerun of
   `pnpm install --frozen-lockfile` after a lockfile change; `pnpm run` refuses stale dependencies
   rather than refreshing them (`verifyDepsBeforeRun: error`). Set them in the environment settings,
   not only in the install script, so they remain available during the agent phase. Do not put store
   or cache overrides back in `pnpm-workspace.yaml`: local checkouts and worktrees should use the
   machine’s shared external store. The cloud paths are covered by the existing `.pnpm-store` ignore
   rule.

   Also add these non-secret **Environment variables**:

   ```dotenv
   XDG_CONFIG_HOME=/workspace/.config
   XDG_CACHE_HOME=/workspace/.cache
   WRANGLER_LOG_PATH=/workspace/.wrangler/logs/
   WRANGLER_REGISTRY_PATH=/workspace/.wrangler/registry
   ```

   The XDG settings give tools that honor them writable configuration and cache directories instead
   of the defaults under the read-only home directory. Keep them alongside the pnpm environment
   variables and the explicit Wrangler paths; each controls a different set of writes. Changing
   `XDG_CONFIG_HOME` also changes where Wrangler looks for its local configuration, so use the
   environment's `CLOUDFLARE_API_TOKEN` for cloud diagnostics rather than relying on a
   home-directory login.

   SvelteKit loads the Cloudflare adapter during `prepare`, checks, and tests. Wrangler otherwise
   writes logs under `~/.config/.wrangler/logs`, and Miniflare writes its worker registry under
   `~/.config/.wrangler/registry`. The log failure is nonfatal, but the registry failure prevents
   Vitest from starting. The explicit Wrangler overrides keep both paths writable, and the XDG
   settings cover other configuration and cache writes without changing `HOME`.

6. Keep the start skill free of Node or `PATH` activation steps. pnpm selects the pinned runtime
   itself.
7. Set agent internet access to the restricted or allowlist mode, and allow `api.cloudflare.com`.
   Setup scripts have internet access separately; the agent needs this host during its working phase
   to fetch build logs.
8. Save the environment and select **Reset cache** if it existed before these changes.
9. Start a new cloud task using this environment.

Codex secrets are available to setup scripts but are removed before the agent phase. The log helper
runs during the agent phase, so storing the token in Codex’s **Secrets** section does not work.
`CLOUDFLARE_API_TOKEN` is therefore agent-visible. Its account restriction and read-only permission
are the security boundary; never replace it with a broader Cloudflare token.

## Validation

In one new session for each environment, run the following commands from the repository checkout.
This is environment acceptance, not an every-task baseline. Subsequent tasks start with the focused
checks in [agent-verification.md](agent-verification.md). For Codex, first use
`cd /workspace/mistria-fyi` if the shell starts in `/workspace`; the parent directory has no package
manifest and does not load the repository's pnpm workspace settings.

```sh
node --version
pnpm exec node --version
pnpm --version
pnpm install --frozen-lockfile
pnpm run check
pnpm run test
pnpm run messages:compile
pnpm run cloudflare:logs -- <build-uuid>
```

`pnpm exec node --version` must match `.node-version` in both environments. Bare `node --version`
must also match it for Claude, and print a 24.x release of at least 24.15 for Codex; UI messages
must compile from the checked-in catalogs; the log command must print timestamped build-log lines.
Use a real build UUID; the command intentionally rejects the `<build-uuid>` placeholder. For Claude
with a protected API credential, `CLOUDFLARE_API_TOKEN` should be unset even though the log request
succeeds.

Install, check, and tests must exit successfully. When filtering their output with `tail`, enable
`set -o pipefail` first so the pipeline preserves failures from pnpm instead of reporting `tail`’s
successful exit status. Keep the full output when diagnosing failures: the last few stack frames can
hide the actual error message.

For Claude, also run:

```sh
gh auth status
```

Claude's GitHub proxy should authenticate `gh` for the attached repository. For Codex, an
unauthenticated `gh auth status` does not mean the repository integration is broken. Codex's product
integration can attach the repository and manage the task or pull request without placing a GitHub
token in the agent shell. Confirm that the task opened the requested branch and that
`git status --short --branch` reports the expected clean checkout; do not add a personal GitHub
token merely to make `gh auth status` pass.

If setup fails before the agent starts, inspect the setup output first. A checksum error means the
Node archive or checksum response was incomplete and the environment should be retried. A frozen
lockfile error means `package.json` and `pnpm-lock.yaml` disagree and must be fixed in the
repository, not bypassed with a non-frozen install. After changing either environment’s setup
fields, start a new session; for Codex, reset its cached container as well.
