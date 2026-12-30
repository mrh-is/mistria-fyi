# Development Workflow Guide

> Detailed workflow reference for Mistria Field Guide development, including setup, worktree
> management, planning, test-driven development, and verification.

---

## 1. Local Setup Requirements

> **New machine?** Follow [machine-setup.md](machine-setup.md); it holds the per-platform install &
> login steps. Run `node scripts/machine-doctor.ts` (with `node`, not through pnpm) to see which
> prerequisites are present, missing, or the wrong version; `--for` limits it to the sections your
> work needs (see machine-setup.md). It changes nothing. If a tool is missing or broken mid-task,
> agents stop & report instead of repairing it ([Tooling failures](../AGENTS.md#tooling-failures)).

- **Node.js**: `.node-version` is the single source of truth (Node 24 LTS). `package.json`’s
  `devEngines.runtime` repeats it with `onFail: "download"`, so `pnpm install` downloads that exact
  release (checksummed in `pnpm-lock.yaml` for every platform) into the pnpm store and links it as
  `node_modules/.bin/node`. Every `pnpm run`, `pnpm exec`, and package binary then runs the pinned
  Node, whatever the shell’s own `node` is. No version manager or shell activation is needed, which
  matters for agent shells that never run mise or fnm hooks. Every repository entry point (each
  `node`/`tsx` target in `package.json`, the workflows, the Git hooks, & the shell scripts, plus
  `vite.config.ts` and the Playwright configs) imports `#scripts/lib/require-pinned-node` first, so
  a bare `node scripts/….ts` on another release exits with a message pointing at `pnpm run` or
  `pnpm exec node` instead of running silently. `scripts/lib/pinned-node.test.ts` finds those entry
  points and fails when one lacks the guard; the agent hooks and the machine doctor (which must run
  on any Node to report a wrong one) are the exemptions. To move the pin, edit both files and run
  `pnpm install`; `tests/ci-workflow.isolated.test.ts` fails when they disagree. Check with
  `pnpm exec node -v`. `package.json`'s `engines` accepts 24.15 up to (not including) 27, so Codex
  cloud can use its preinstalled patch release & contributors can keep a newer system Node; the
  machine doctor checks the shell's own `node` against that range only.
- **ShellCheck**: `pnpm run lint` runs the system `shellcheck`. CI uses the runner image's copy, and
  `scripts/setup-cloud-agent.sh` installs it with apt. Local install: see machine-setup.md.
- **Package Manager**: Use **pnpm** exclusively. Do not use `npm`, `npx`, `yarn`, or `bun`.
- **Dependency Installation**:
  ```sh
  pnpm install --frozen-lockfile
  ```
- **pnpm launcher**: The `packageManager` field pins pnpm, and your installed pnpm downloads and
  runs that version. pnpm 12 ships as a native executable, which pnpm 11's launcher runs through
  Node and fails with `SyntaxError: Invalid or unexpected token`. Before or when the pin moves to
  pnpm 12, upgrade the machine's pnpm itself to 12 (for example `pnpm self-update 12`, or your
  installer's equivalent). As a stopgap, put the downloaded native pnpm 12 executable first on
  `PATH` so nested scripts use it too. CI uses `pnpm/setup`, which installs the native binary
  directly and isn't affected.
- **Environment Configuration**: Copy `.env.example` to `.env` if local environment variables are
  required.
- **Cloud agents**: Configure Claude Code cloud and Codex cloud with the shared setup script and
  read-only Cloudflare access in [cloud-agent-environments.md](cloud-agent-environments.md).

---

## 2. Git Worktree Mechanics & Workspace Isolation

Worktrees are optional. They prevent edit collisions, dirty-state confusion, and branch-switching
interference when several sessions work at once; see [Worktrees](../AGENTS.md#worktrees).

### Worktree creation

Create and set up a worktree with one command. The checkout you run it from needs current
dependencies, so after a `git pull` that changes the lockfile, run `pnpm install --frozen-lockfile`
first:

```sh
pnpm run worktree:new <slug> [starting-branch]
```

The slug uses lowercase letters & digits separated by single hyphens. `start-work issue` adds the
issue number prefix. The script validates the slug, fetches the starting branch (default `main`),
creates `.worktrees/<slug>` on a matching branch from the refreshed `origin/<starting-branch>` under
the main checkout, removes the worktree & branch again if a later step fails, refuses to run if
`.worktrees/` is not gitignored, links `pipeline/input/` & every `.worktreeinclude` entry from the
main checkout, and runs `pnpm install --frozen-lockfile` and `pnpm run prepare` (Husky hooks,
generated UI messages, & `svelte-kit sync`). The link & install steps live in
`scripts/setup-worktree.ts`, which skips entries already present or missing from the main checkout.
Both scripts run under Node so Windows behaves the same; see
[Worktrees & Verification on Windows](#worktrees--verification-on-windows).

Before creating the harness worktree, fetch the intended starting branch and use its refreshed
remote tip as the base. Setup installs dependencies; it does not move an existing worktree or
refresh its base. When working directly on a starting branch, pull with `git pull --ff-only` before
edits; stop on divergence rather than resetting existing work.

Agents with their own managed worktree directory (for example `.claude/worktrees/`) may use it
instead; run the setup steps from inside it:

```sh
node scripts/setup-worktree.ts
```

It refuses to run in the main checkout. For subagents, see
[Worktree mechanics](agent-reference.md#worktree-mechanics).

<details>
<summary>Manual fallback</summary>

```sh
git check-ignore -q .worktrees/placeholder
git fetch origin main
git worktree add .worktrees/<slug> -b <slug> --no-track origin/main
cd .worktrees/<slug>
ln -s /path/to/main/repo/pipeline/input pipeline/input
pnpm install --frozen-lockfile
pnpm run prepare
```

</details>

### Codex sandbox

Codex's default `workspace-write` sandbox disables command-network access & keeps `.git` read-only,
including the resolved Git directory for linked worktrees. That protects normal source edits, but
`pnpm install`, `gh`, & remote Git commands need network access, while `git worktree add`, staging,
commits, & ref updates require an approved sandbox escalation. This project's `.codex/config.toml`
enables command-network access with `[sandbox_workspace_write]` and `network_access = true`, while
keeping `sandbox_mode = "workspace-write"` and `approval_policy = "on-request"`. It leaves
`approvals_reviewer` to each contributor’s own config. Git-metadata operations can request a narrow
escalation; command allowlists in `.codex/rules/default.rules` do not grant filesystem or network
access. If the active managed environment disallows escalation, report the limitation rather than
weakening the sandbox or bypassing isolation.

For local macOS Codex worktrees, setup requires `pnpm_config_store_dir` to name the shared global
store configured in the user-level Codex config, and passes it explicitly to install & prepare. Make
pnpm’s home writable through `sandbox_workspace_write.writable_roots` as described in
[machine setup](machine-setup.md#codex-shells). Setup stops with that docs pointer when the variable
is unset; it also disables the module-purge prompt for that isolated checkout. Keep the configured
store in the parent shell for subsequent commands & approved setup retries:

```sh
: "${pnpm_config_store_dir:?Configure the shared store per docs/machine-setup.md}"
pnpm_config_confirm_modules_purge=false node scripts/setup-worktree.ts
```

Preparation generates hooks in the checkout. Configure the shared hook path once per clone using
[machine setup](machine-setup.md#git-hooks).

GitHub CLI downloads run logs into its cache even though `gh run view --log` is read-only against
GitHub. Use a writable temporary cache in the sandbox instead of granting access to `~/.cache/gh`:

```sh
XDG_CACHE_HOME="$(mktemp -d /private/tmp/mistria-gh-cache.XXXXXX)" gh run view <run-id> --log-failed
```

The command-scoped override leaves the normal user cache unchanged. Remove that temporary directory
after inspecting the logs, which may contain sensitive build output.

Both browser suites use `scripts/playwright-preview.ts`. It records build/spawn/exit phases, elapsed
time, subprocess stdout & stderr, and a `/en` readiness probe every five seconds to
`.playwright-artifacts/preview-<port>.log`. A startup timeout leaves the probes & output already
written to disk, distinguishing a refused connection, HTTP response, spawn failure, or early exit.
Graceful SIGINT/SIGTERM shutdown also records the last probe; Playwright’s default force-kill cannot
produce a final shutdown entry. CI preserves these logs in each suite’s failure report. The
diagnostic probe does not decide readiness, extend Playwright’s timeout, or restart the subprocess;
retain the original failure when assessing reliability.

### Shared vs. Isolated Worktree Resources (`.worktreeinclude`)

Worktree setup links these ignored local entries from the main checkout:

- **`pipeline/input/`** (game assets): Shared read-only resource, always symlinked
  (`SHARED_DIRECTORIES` in `scripts/setup-worktree.ts`). It is deliberately absent from
  `.worktreeinclude`, which Claude Code copies into new worktrees, so the assets are never
  duplicated. To link it by hand:
  ```sh
  ln -s /path/to/main/repo/pipeline/input pipeline/input
  ```
- **`.worktreeinclude`** entries:
  - **`.env` / `.env.*`**: Machine-local environment configuration files. Symlink or copy from the
    main checkout.
- **Worktree-Isolated Entries**:
  - **`node_modules/`**, **`.svelte-kit/`**, **`.cloudflare/`**: Never copy or link across
    worktrees. Run `pnpm install --frozen-lockfile` to install dependencies independently.
  - **`pipeline/output/`**: Writable generated directory. Must remain strictly isolated to each
    worktree to prevent race conditions during pipeline execution.

---

## 3. Planning & approval workflow

Mistria Field Guide uses explicit planning and approval gates for changes that need design work.

### Scope the change

[Task scope](../AGENTS.md#task-scope) has the rules for reading an issue & deciding whether to start
it. Use the smallest process that fits the change: small, well-specified maintenance work doesn’t
need a separate specification or implementation plan.

### Issue status

[Issue triage](agent-workflow.md#issue-triage) defines the status labels, “blocked by”
relationships, & the `delegate: small agent` label. Applying labels requires triage access, so
outside contributors say on the issue that they are taking it.

### Attribute agent-authored content

Commit trailers record who wrote the change. Issue labels track which agent is working on it. See
[agent attribution](agent-workflow.md#agent-attribution) for trailer & signature formats.

### Explicit approval & planning gates

These gates apply when requirements need further design or planning. Clear existing acceptance
criteria authorize implementation within that scope without another approval round.

1. **Design**: Explore intent, requirements, and subsystem impact before planning.
2. **Specification Gate**: For changes that need a written design, obtain explicit user approval on
   specifications before drafting implementation steps.
3. **Plan Gate**: For changes that need a written implementation plan, obtain explicit user approval
   before editing code.
4. **Keep Approval on the Issue or PR**: Specifications, plans, & their approval live in the issue
   or PR. Don’t commit them to the repository.
5. **Execution Checkpoints**: Respect pause points and review checkpoints specified in execution
   plans.

---

## 4. Test-First Development & Test Matrix

Mistria Field Guide uses Vitest for unit testing across both application logic and data extraction
pipelines.

### Test-Driven Development (TDD) Lifecycle

1. **Red**: Write a failing unit test in `src/` or `pipeline/` that reproduces an issue or defines
   new behavior.
2. **Green**: Write the minimal implementation code necessary to pass the test.
3. **Refactor**: Clean up the implementation while maintaining passing tests.

### Test file placement

Tests sit next to the module they cover, so moving or deleting a module takes its test with it.

- **Unit & module tests** are siblings: `foo.ts` → `foo.test.ts`. Do not create `__tests__/`
  directories or mirror the source tree elsewhere.
- **Runtime or requirement variants** use a suffix, not a directory: `foo.client.test.ts` for
  browser-only tests, `foo.cold.test.ts` for tests that need an unloaded names cache,
  `foo.isolated.test.ts` & `foo.isolated.client.test.ts` for tests that mock or reset modules, and
  `foo.assets.test.ts` for tests that need game assets. `vite.config.vitest.ts` selects them by
  glob.
- **Large test files** split by suffix so they sort beside their source: `progress.test.ts` &
  `progress.renown.test.ts`. Two suffixes name a kind of check rather than a slice:
  `.invariants.test.ts` asserts properties every record of a data set must hold (for example
  `tracker-data.invariants.test.ts`), and `.completeness.test.ts` asserts that a data set has an
  entry for every key it should (for example `names.completeness.test.ts`).
- **Whole-app or repo-level suites** (accessibility, PWA, CI workflow checks, checks of
  `src/app.css` or other non-module files) live in top-level `tests/`, because they exercise the
  built app or the repository rather than one module.
- **Shared test helpers** live in `src/lib/test-utils/`; reuse them rather than copying a local
  builder or stub. [The testing inventory](testing-inventory.md#shared-helpers) lists them.

The committed `.vscode/settings.json` nests each test under its source in the VS Code explorer, so
colocated tests don’t double the length of directory listings. It also points the Vitest extension
at `node_modules/.bin/node`, the pinned Node that `pnpm install` links from `devEngines.runtime`.
Without it, the extension starts Vitest with whatever `node` is first on `PATH`, and
`require-pinned-node` (the first import in `vite.config.ts`) exits on any other release, which the
extension reports only as “There were errors during config load.” The ESLint extension gets the same
runtime through `eslint.runtime`: it otherwise runs on VS Code’s bundled Node, and
`eslint.config.js` loads `vite.config.ts` for the SvelteKit config, so the guard stops the ESLint
server too (“Server process exited with code 1”).

- Run `pnpm install` (or `node scripts/setup-worktree.ts` in a worktree) before opening the folder.
  Until the link exists, the extension fails to spawn `node_modules/.bin/node` (`ENOENT`).
- The extension honors `vitest.nodeExecutable` only with its default `vitest.shellType`,
  `child_process`. With `"vitest.shellType": "terminal"` in your user settings, it runs the
  terminal’s `PATH` node instead and fails the same way.
- On Windows, pnpm usually links the runtime in `node_modules\.bin` as shims (`node.cmd`,
  `node.ps1`, and an extensionless shell script), which the extension can’t spawn without a shell,
  so the committed value likely fails there. A user-level `vitest.nodeExecutable` can’t fix it,
  because VS Code applies the workspace’s `.vscode/settings.json` over user settings. Instead, edit
  the committed file locally & keep the edit out of commits:
  1. Print the pinned runtime’s real path with `pnpm exec node -p process.execPath`.
  2. Set `vitest.nodeExecutable` & `eslint.runtime` in `.vscode/settings.json` to that path.
  3. Run `git update-index --skip-worktree .vscode/settings.json`, so Git ignores the local edit.
     Undo it with `--no-skip-worktree` before pulling a change to that file, then reapply.

### Executing Tests

Start with the test file that covers the change, using the commands in
[Focused checks](agent-verification.md#focused-checks). The [project table](#test-projects) lists
every project.

Broaden only when the changed contracts require it. Full-suite commands are references for CI or the
explicit full-local-matrix exceptions in [agent-verification.md](agent-verification.md); do not run
them as a session baseline.

- **Run All Unit Tests** (asset-independent):
  ```sh
  pnpm run test
  ```
  This command passes in a fresh clone without `pipeline/input/`. CI runs the same suite through its
  `test:budgets` step (`node scripts/vitest-timings.ts`), which reports per-file timings & applies
  the [timing limits](#vitest-time-budgets).
- **Measure coverage** (opt-in; the same suite plus v8 coverage):
  ```sh
  pnpm run test:coverage
  ```
  Coverage covers `src/lib/engine/`, `src/lib/stores/`, & `pipeline/src/`. It's reported, not gated:
  the terminal prints a summary, `coverage/index.html` has per-line detail, and CI writes a per-area
  table with the least-covered files to the nightly test job's summary. PRs & main pushes run the
  suite without coverage; scheduled runs collect coverage. Plain `pnpm run test` and single-file
  runs don't measure coverage, so they cost nothing extra.
- **Run application tests only** (`src/`: the `app`, `isolated`, `cold`, `client`, &
  `client-isolated` projects):
  ```sh
  pnpm run test:app
  ```
  `pnpm run test:client` runs only the `client` & `client-isolated` projects.
- **Run data pipeline tests only** (`pipeline/`):
  ```sh
  pnpm run test:pipeline
  ```
  This command is also asset-independent.

### Vitest time budgets

CI runs the `test:budgets` step (`node scripts/vitest-timings.ts`) over every asset-independent
project. Pull requests skip two groups of tests that they can’t affect:

| Tests                              | A pull request runs them when it changes                                                                                                                                         |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `relay/**`                         | `relay/**`, the relay test’s Vitest setup in `scripts/`, or a shared input                                                                                                       |
| `scripts/**`, except the two below | `scripts/**`, `pipeline/**`, `.github/workflows/**`, `.husky/**`, `.claude/settings.json`, `.codex/hooks.json`, `playwright*.config.ts`, `stylelint.config.*`, or a shared input |

The shared inputs are `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `.node-version`,
`vite.config.*`, `tsconfig*`, & `.github/workflows/ci.yml`. Pipeline tests always run, since
pipeline code imports from `scripts/`. The `playwright-satoshi` & `sprites/sprite-manifest` tests
load browser fixtures or app modules, so they always run too. Main pushes, scheduled runs (except on
[quiet nights](#nightly-report)), & manual dispatches run both groups. The change detector sets
`VITEST_RELAY_CHANGED` & `VITEST_SCRIPTS_CHANGED`, and `vite.config.vitest.ts` drops a group only
when its variable is `false`. A new `scripts/` test that reads app or test files needs those paths
in the filter or a place in the always-run list.

Direct local runs include every gated test, so test-only edits can be verified with the focused
command. The `test:budgets` step publishes all per-file test & hook durations, slowest first, in the
job summary & the `vitest-timings` artifact. Vitest uses half the available CPUs (at least one
worker, capped at four). The JSON also records CPU count, coverage mode, & whole-command wall time,
which includes imports, environment setup, transforms, startup, & report generation.

In CI, every Vitest project retries a failing test once; local runs do not retry by default. A
second failure still fails the run. The timing reporter warns with the full name of every test that
passes on retry, lists all retries in the summary, & records their counts & final results in
`timings.json`. A file with retries keeps its full duration but only warns on timing, since that
duration includes repeated attempts & hooks. Other files keep the limits below. For a focused
reporter run, pass a test path to `pnpm exec node scripts/vitest-timings.ts`. See
[the retry decision](https://github.com/mrh-is/mistria-fyi/blob/fe6cf301719fb3e85cbcc43312c6a08a101538ac/docs/decisions/2026-11-01-visible-vitest-retries.md).

A slow test costs time, not correctness, so timing fails a run only when the pull request can fix
it:

| A test file’s tests & hooks take                 | Pull request that changes the file | Anything else |
| ------------------------------------------------ | ---------------------------------- | ------------- |
| Up to 5 s                                        | Nothing                            | Nothing       |
| Over 5 s                                         | Warning                            | Warning       |
| Over 15 s (over 30 s for `relay/worker.test.ts`) | **Fails**                          | Warning       |

“Changes the file” means the test file itself is in the pull request’s changed files, so a new or
renamed file counts, as does each file that a slow one is split into. A source change that slows a
test it doesn’t edit only warns; the nightly report covers that case. The 15 s line sits well clear
of runner noise: one file measured 5.1–11.4 s across #13’s runs. Nothing else about timing fails a
run or kills Vitest. The job’s 10-minute timeout is the only bound on a hung suite. Missing timing
reports, invalid measurements, & unsuccessful tests still fail the step. Before this rule, ceilings
on wall time & every file failed 22 of 51 failed runs with no failed assertion; see
[the decision](https://github.com/mrh-is/mistria-fyi/blob/fe6cf301719fb3e85cbcc43312c6a08a101538ac/docs/decisions/2026-10-31-timing-limits-follow-the-diff.md).

The local Workers integration file, `relay/worker.test.ts`, has its own 30 s line for both warnings
& failures. It runs real workerd eviction, hibernating WebSocket closure, & SQLite runtime restarts,
with measured provider-runtime waits totaling about 20 seconds. Its sequencer starts this file first
within its pool, preserving the default order for all other files, so runtime waits overlap ordinary
tests even with a cold timing cache; see [the decision](decisions/2026-10-29-sync-relay.md).

Coverage runs nightly because local measurements do not establish that it is free in CI. Coverage
runs can’t fail on timing, because no pull request is involved.

On a failed pull request, “CI passed” notes jobs also failing on `main`’s latest completed,
non-cancelled push & links that run; this context never changes a check result or establishes a
shared cause.

### Nightly report

The scheduled CI run repeats the full suite only while `main`’s latest commit is at most two days
old. After that, the night is quiet: the suites have already passed or failed on that commit, so CI
skips them & runs only the report below, because new dependency advisories don’t need a push. To run
everything anyway, dispatch the workflow manually; coverage runs only on the schedule.

The scheduled CI run’s `nightly-report` job (`scripts/nightly-report.ts`) reads the `vitest-timings`
artifacts from up to 10 recent pushes to `main`, which run without coverage, & compares medians, so
one slow runner can’t raise a finding. It reports a file with at least 3 samples over its warning
line, or a median wall time over 120 s.

It also lists every retried test found in these artifacts, with its project, file, full name, retry
count, final result, & number of affected runs. Retries are reported even with only one timing
sample. Older artifacts without retry fields remain readable.

The job also runs `pnpm audit --audit-level=moderate --json` without installing dependencies. It
reports moderate-or-higher advisory entries after pnpm applies `auditConfig.ignoreGhsas`. The raw
metadata counts include accepted exceptions, so those counts don’t determine findings. An advisory
is a finding, not a scheduled-job failure; an audit that can’t run or returns unusable JSON fails
the job before changing the issue.

Findings live in one “Nightly CI report” issue. The job files it, edits it in place, & closes it
only when timings, retries, & advisories are clear. With one or two timing samples, it skips timing
findings but still reports advisories & retries, retaining earlier findings with a note that they
haven’t been rechecked. Repeated incomplete updates replace old advisories & status notes without
duplicating the retained warnings. A complete timing check replaces the earlier warnings with fresh
findings. Without advisories or retries & with too few timing samples, it leaves the issue alone.
Artifacts expire after 14 days, so after two weeks without a push to `main` there are no timing
samples, and the job passes. If a passing push from the last 14 days should have a timing artifact
but the job can’t read any samples, it publishes any advisories & then fails, because the timing
report can’t read its data. A failure to list pushes to `main`, or an empty list, also publishes any
advisories before failing. This job doesn’t count toward “CI passed”.

The same job also keeps the “Automated accessibility regression detected” issue, so it waits for the
scheduled `accessibility` job & runs whatever that job’s result, unless the run was cancelled. An
accessibility regression is a product bug, so it gets its own Bug issue instead of a line in the
nightly report. On failure, the job opens that issue, or comments on it if it’s already open, with
up to 10 violations from the shard reports. After a passing run, it comments & closes the issue. If
the accessibility job failed without a usable report, or was skipped on a night that wasn’t quiet,
the job fails without changing that issue. A quiet night leaves the issue alone. Each report still
runs when the other fails.

### Test projects

`vite.config.vitest.ts` splits Vitest into projects by what each test needs to run.
[Focused checks](agent-verification.md#focused-checks) covers passing `--project` for focused runs.
Select a whole project with `pnpm exec vitest run --project=<name>`.

| Project           | Files                                                              | Environment & setup                                               |
| ----------------- | ------------------------------------------------------------------ | ----------------------------------------------------------------- |
| `app`             | `src/**/*.test.ts`                                                 | Node, SvelteKit stand-ins & preloaded names, shared registry      |
| `isolated`        | `src/**/*.isolated.test.ts`                                        | As `app`, isolated per file                                       |
| `cold`            | `src/**/*.cold.test.ts`                                            | Node, isolated per file, no names preload                         |
| `client`          | `src/**/*.client.test.ts`                                          | happy-dom & Testing Library, shared registry                      |
| `client-isolated` | `src/**/*.isolated.client.test.ts`                                 | As `client`, isolated per file                                    |
| `pipeline`        | `pipeline/**/*.test.ts`                                            | Plain Node without the app's Vite plugins, shared registry        |
| `node`            | `*.test.ts` under `eslint-rules/`, `scripts/`, & `tests/`          | Plain Node without the app's Vite plugins, shared registry        |
| `node-isolated`   | `*.isolated.test.ts` under `eslint-rules/`, `scripts/`, & `tests/` | As `node`, isolated per file                                      |
| `assets`          | `**/*.assets.test.ts`                                              | Installed game assets; local only, excluded from `test`           |
| `saves`           | `**/*.saves.test.ts`                                               | Private real saves; CI fetches them from R2, excluded from `test` |

Every project restores spies, stubbed globals, & stubbed environment variables before each test. Set
up spies and `vi.stubGlobal()` in the test or `beforeEach`, rather than relying on suite-level
stubs. A new tier gets its own project rather than another entry in an exclude list.

Projects marked “shared registry” reuse one module graph per worker rather than re-importing tracker
data, names, & Svelte for every file; that import & setup work was most of the `app` & `client`
projects’ time (#707). Module-level state therefore carries between files in a worker. A test that
calls `vi.mock()`, `vi.doMock()`, or `vi.resetModules()` uses the `*.isolated.test.ts` suffix
(`*.isolated.client.test.ts` for happy-dom tests) and runs in `isolated`, `node-isolated`, or
`client-isolated`; the pipeline has no isolated project yet. `tests/vitest-isolation.test.ts`
enforces that. Tests that need an unloaded names cache use the `*.cold.test.ts` convention and run
in `cold` without preloads. `tests/vitest-projects.test.ts` fails when a tracked test file belongs
to no project or to more than one.

#### Shared client cleanup

`src/vitest-setup-client-state.ts` resets the worker’s shared state before each `client` file. After
each test, it unmounts Testing Library components and runs the same reset. Suites still dispose of
resources they create directly, such as their own `$effect.root` or event listeners. Seed shared
state in `beforeEach`: the reset undoes a file’s top-level code before its first test.

| State                     | Teardown                                                                                                                                                                                                 |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `userState`               | Clears browser storage before loading & resetting the store. Flushes the reset’s effects before clearing storage again.                                                                                  |
| `toolbarState`            | Clears search, filters, disclosure state, panel clearance, & page registrations.                                                                                                                         |
| `$app/state`              | `pageStub.reset()` restores the English page, HTTP 200, & `updated.current`.                                                                                                                             |
| `theme` & locale          | Restores the system theme & default locale reader. Removes the document’s dark class & test theme-color meta tag.                                                                                        |
| Row-reveal scheduler      | Unmount cancels each list’s frames. The shared reset clears the queue, frame budget, & cached height.                                                                                                    |
| Reload holds              | Unmount releases component-owned holds. A hold that remains fails the test that left it, then teardown clears it.                                                                                        |
| Sync notice & toasts      | Clears the sync notice, Sonner’s queue, & its removal timers. The receiver & courier stay idle in the shared project. Tests that drive them run in `client-isolated`.                                    |
| Browser stubs & DOM       | Restores spies, `vi.stubGlobal()` replacements, environment stubs, & real timers. The default `matchMedia` & `Element.animate` stubs keep no call history. Empties `document.body` & both storage areas. |
| Tracking reminders        | Closes the install nudge. A stale backup toast id is harmless because Sonner’s ids keep counting.                                                                                                        |
| Undo toast id             | Stays set. Dismissing a stale id does nothing, and Sonner’s ids keep counting.                                                                                                                           |
| Sync diagnostics          | Stays in memory. Only the courier & receiver write it, and they stay idle in the shared project.                                                                                                         |
| Relay & Turnstile sources | Stay at their defaults. Only `client-isolated` tests call `setRelayClient()` or `setTurnstileTokenSource()`.                                                                                             |
| Names & collators         | Keeps the cache warm. Tests that need an empty cache use `cold`.                                                                                                                                         |

The existing CI test job shuffles the shared client files and logs the seed. It keeps the other
projects’ ordering & the relay’s head start. Reproduce the scheduled order with
`CI=true VITEST_RELAY_CHANGED=false pnpm exec vitest run --project client --sequence.seed=<seed>`.
Worker assignment can still vary. To exercise both client projects with Vitest’s file shuffler, run
`VITEST_RELAY_CHANGED=false pnpm exec vitest run --project client --project client-isolated --sequence.shuffle.files --sequence.seed=<seed>`
outside CI.

### Local real-data verification

Changes to the pipeline parser, evaluator, extractors, or shared tracker-data contract require two
additional local checks against the installed game assets:

```sh
pnpm run test:pipeline:assets
pnpm run pipeline:assets
```

`test:pipeline:assets` validates the canonical fixture against one source per platform. On Windows
it reads Steam's installed `Fields of Mistria/assets.zip`, materializing only structured TOML; never
unpack the full archive without explicit approval. On macOS & Linux it reads
`pipeline/input/vX.Y.Z/assets` for the committed tracker data's version. Neither platform falls back
to the other's source, so a machine without its own fails the run rather than testing something
else. Set `MISTRIA_ASSETS=/path/to/assets` or `MISTRIA_ASSETS=/path/to/assets.zip` to use another
test input. The full pipeline currently requires an extracted assets root via its positional
argument or `MISTRIA_ASSETS`; when `misc.version` is absent, pass `--version=X.Y.Z`. It regenerates
`src/lib/data/tracker-data.json`; review that diff before committing. CI cannot run either command
because licensed game assets are not distributed with the repository.

The commands above cover routine regeneration from the same game version. When moving pipeline input
to a new Fields of Mistria version, follow the
[game version update protocol](game-version-update-protocol.md) instead. It requires a semantic data
diff and separate compatibility decisions for persisted state, backups, & save imports.

---

## 5. Verification matrix

The contract is stated in [verification policy](agent-verification.md): focused checks locally, the
complete matrix in CI on every pull request, and the full local matrix only for the listed
exceptions. This section is the command reference.

### During development

[Focused checks](agent-verification.md#focused-checks) lists what to run during development, &
[Exit status](agent-verification.md#exit-status) covers confirming each result.

### CI

`.github/workflows/ci.yml` runs on every pull request and main push. The steps it runs are the ones
`STEPS` lists in [scripts/verify.ts](../scripts/verify.ts), each naming its CI job; a job runs a
step with `pnpm run verify -- --step=<name>`. Add or change a step there, not by copying a command
into the workflow, & give a new step both a `STEPS` entry & its `--step` line in `ci.yml` (the CI
test fails until both exist). Some steps run only in CI: the scoped audit, the budgeted Vitest run
(file timing limits, coverage only nightly), & the pull-request-only stale-translation check are
outside the default `verify` matrix.

The audit blocks pull requests & main pushes only when they change `package.json`, `pnpm-lock.yaml`,
`pnpm-workspace.yaml`, or `.github/workflows/ci.yml`. For example, a CSS-only pull request skips the
audit; a lockfile change still fails on a moderate-or-higher advisory. Manual dispatches always
audit. Scheduled advisories go to the [nightly report](#nightly-report). The local opt-in audit
step, `pnpm run verify -- --step=audit`, stays available.

`.github/workflows/ci.yml` also runs the accessibility and PWA Playwright suites against the build
job's output when `src/`, `static/`, `tests/`, or their configs change; see
[accessibility testing](accessibility-testing.md) and [PWA verification](pwa-verification.md). Its
“CI passed” job aggregates the merge checks & accepts skipped audits, browser jobs, & suites on a
quiet night. Scheduled reporting jobs stay outside that gate, so it is the one check to require for
merging.

### Linting & formatting

`pnpm run lint` runs five tools, each covering what the others can't:

| Tool       | Config                | Covers                                                                                  |
| ---------- | --------------------- | --------------------------------------------------------------------------------------- |
| oxfmt      | `oxfmt.config.ts`     | Formatting, import-statement sorting, & Tailwind class sorting, in every file type      |
| oxlint     | `oxlint.config.ts`    | Every script, including `.svelte` `<script>` blocks; type-aware rules through tsgolint  |
| ESLint     | `eslint.config.js`    | `.svelte` only: eslint-plugin-svelte, template-aware unused variables                   |
| Stylelint  | `stylelint.config.js` | Scoped CSS; see [styling](styling.md#lint-rules)                                        |
| ShellCheck | `.shellcheckrc`       | Every tracked `*.sh`, through `pnpm run lint:shell`, which uses the system `shellcheck` |

oxlint enables every category except `nursery` & `restriction`, with the `eslint`, `typescript`,
`unicorn`, `oxc`, `import`, `promise`, & `node` plugins (plus `vitest` for `*.test.ts`), and adds
four `nursery` rules (one of them, `no-undef`, only for JavaScript files), eight `restriction`
rules, and eslint-plugin-perfectionist (as an oxlint JS plugin) for sorting types, unions, enums, &
named exports. Oxlint's own `sort-keys` & `sort-imports` sort object keys & the names in an import.
`sort-keys` puts uppercase first & has no exceptions, so use an array where order matters. An oxlint
upgrade that adds a rule to an enabled category fails lint until its findings are fixed or the rule
is turned off with a reason. New `nursery` & `restriction` rules stay off, so check the release
notes for ones worth naming.

Every tool starts from its defaults; the [Oxlint rule policy](#oxlint-rule-policy) says when to
depart from them. Don't list a rule that its category already enables, an option that matches the
default, or an ignore pattern that `.gitignore` covers.

#### Test rules

oxlint owns every test rule; no ESLint plugin is needed, because oxlint ships the Vitest rules
natively and loads `eslint-plugin-playwright` as a JS plugin (the same way as perfectionist).

| Rule                             | Owner                                 | Scope                                                    |
| -------------------------------- | ------------------------------------- | -------------------------------------------------------- |
| `vitest/expect-expect`           | oxlint, built in                      | `*.test.ts`                                              |
| `vitest/no-conditional-expect`   | oxlint, built in                      | `*.test.ts`                                              |
| `playwright/no-wait-for-timeout` | `eslint-plugin-playwright`, in oxlint | `tests/**/*.spec.ts`, `tests/pwa`, accessibility helpers |
| `playwright/no-raw-locators`     | `eslint-plugin-playwright`, in oxlint | Same, except the three files below                       |

Wait with `expect(...).toBeVisible()`, `expect.poll`, or `settledBox`, never a sleep. Prefer
`getByRole`, `getByLabel`, and `getByTestId`. Where a role can't express the query (an anchor id, a
decorative `data-*` hook), put the raw locator in a helper or add a one-line
`oxlint-disable-next-line playwright/no-raw-locators -- reason`. `geometry.spec.ts`, `seo.spec.ts`,
and `support/geometry.ts` are exempt in `oxlint.config.ts`: they measure layout on `data-*` hooks
and read `<meta>` tags, which have no role or accessible name.

TypeScript's `noImplicitReturns` stands in for oxlint's `typescript/consistent-return`, which can't
see that an exhaustive `switch` returns on every path. It also wants `return undefined` in a
function that returns a value elsewhere, and `unicorn/no-useless-undefined` removes that.

#### Tool ownership

`tests/lint-ownership.test.ts` writes probe files, lints them, and pins this matrix, so a boundary
change fails a test instead of silently dropping coverage:

| Surface                    | Untyped oxlint rules | Type-aware oxlint rules | ESLint template rules |
| -------------------------- | -------------------- | ----------------------- | --------------------- |
| `.ts`                      | Yes                  | Yes                     | No                    |
| `.svelte.ts`               | Yes, & Svelte’s      | Yes                     | No                    |
| `.svelte` `<script>` block | Yes                  | **No** (gap)            | No                    |
| `.svelte` template         | No                   | No                      | Yes                   |

Type-aware rules (`no-floating-promises`, `no-unsafe-*`, and so on) don't run inside `.svelte`
`<script>` blocks: tsgolint doesn't read `.svelte` files, and typed ESLint on them took over a
minute per run. `svelte-check` still type-checks them. Keep nontrivial async or loosely typed logic
in `.ts` or `.svelte.ts` modules, where the typed rules apply. When tsgolint gains Svelte support,
the probe test fails; that's the trigger to revisit this boundary.

This gap includes `typescript/switch-exhaustiveness-check`. For a union `switch` in a `.svelte`
script, switch on a local variable and use `return value satisfies never;` in the `default` branch.
`svelte-check` reports any union member that reaches that branch. You can also move the switch to a
`.ts` module, where oxlint checks for missing cases.

ESLint reads only `.svelte` files. It can go once Oxlint can do all of this:

1. **Read Svelte templates, for its own rules & JS plugins.** `eslint-plugin-svelte` & our two local
   rules check markup.
2. **Track variables across the script & template.** A variable used only in the markup looks unused
   to Oxlint, and one that only the markup assigns looks like it should be a `const`.
3. **Know Svelte's runes.** Its `no-undef` reports `$state` & `$props` as undefined.
4. **Run `no-restricted-syntax`,** which keeps `$props()` on `let`. A small local rule could replace
   it.

`.svelte.ts` files have no template, so Oxlint runs `eslint-plugin-svelte` on them as a JS plugin.

The same test checks that oxfmt formats `.svelte` files. That needs `oxfmt.config.ts`'s `svelte`
option; without it, `oxfmt --check` skips every `.svelte` file without saying so.

The local ESLint rule `no-raw-internal-href` rejects literal internal routes like `href="/about"`
and accepts `localizedHref(...)` or any other expression. It replaces
`svelte/no-navigation-without-resolve`, which needs type information to recognize `localizedHref()`.

#### Oxlint rule policy

Code style should never be a question, for people or for agents. Strict rules settle each one once,
such as whether an array type is `T[]` or `Array<T>`.

For rules:

1. **On, with default options,** is the starting point for every rule in an enabled category. That
   includes the size limits, such as 10 statements per function.
2. **A rule may be off** only when another rule, a tool, or a platform such as SvelteKit makes it
   impossible to follow. The comment names the other side. If only some files conflict, the rule is
   off only there. For example, `import/no-nodejs-modules` is off for tools & tests, so it still
   guards the app.
3. **A preference is the last resort.** The maintainer decides each one after seeing real examples
   of the fix. The goal is none.
4. **`restriction` stays off as a category,** because Oxlint's source says not to enable it whole:
   its rules ban reasonable code, such as optional chaining, & can contradict each other. The eight
   rules that are on by name each give their reason in the config.
5. **`nursery` stays off as a category,** because its rules are unfinished. Four are on by name.

For tools:

6. **Pick Ox over ES.** When Oxlint or oxfmt can do a job that ESLint or an ESLint plugin does, use
   the Ox tool. ESLint stays only for Svelte templates, until Oxlint can read them.
7. **Use one setup.** Sub-projects use the root config & the root lint command.
8. **Fewer lines win.** Before adding an option or an override, look for a code change that makes it
   unnecessary.

`oxlint.config.ts` sorts every rule that's off for all files into two sections: conflicts &
preferences. The Vitest override repeats them for the test rules.

`eslint/max-lines` allows 300 lines of code in a file, not counting comments & blank lines.
`import/max-dependencies` allows 10 imports, not counting type imports. When a file goes over, split
it where its subject changes. Put the pieces in a folder named after the file, & import each name
from the module that defines it, instead of re-exporting it from the old file. Tests are exempt from
both limits, & `.svelte` files from the import limit. Exempt another file, by name, only when it's a
table of data or exists to bring many modules together.

`eslint/max-statements` allows 10 statements in a function, & `eslint/max-lines-per-function` allows
50 lines, or 150 in tests, where a `describe` block counts as a function. When a function goes over,
move a step into a function with its own name. Exempt a file, by name, only when its function is a
table of data or the maintainer decides that splitting it would make it harder to follow.

`typescript/no-unsafe-type-assertion` is on outside tests. Check a value with a type guard or a
helper, such as `hasKey` in `src/lib/utils/record.ts`. The pipeline reads game data with the helpers
in `pipeline/src/data-shapes.ts` & `pipeline/src/ids.ts`, and the scripts read JSON with
`scripts/lib/check-json.ts`; all of them throw on a value they don’t expect. Where TypeScript can’t
follow the proof, disable the rule on that line and say why the assertion is safe. The rule is off
in tests, because fixtures assert partial objects & branded IDs on purpose, and a wrong assertion
there fails the test.

`typescript/prefer-readonly-parameter-types` is on outside tests, so a function can't change what
it's given unless its parameter's type says so. Declare shared types read-only where they're
defined, with `readonly` fields & arrays. For a parameter written in place, use `Readonly<{ … }>`.
When a function changes a value on purpose, mark it with one of the types in
`src/lib/utils/mutable.ts`:

- `Mutable<T>` marks data that the function edits, as in `(draft: Mutable<ProgressState>)`.
- `Stateful<T>` marks a value whose own fields or methods change it, such as a store, a session, or
  a Playwright `Page`. What its fields hold keeps its own type.

The rule has four limits:

- TypeScript lets you pass a read-only object where a changeable one is expected, as long as its
  read-only members are plain fields. Passing `Readonly<{ day: number }>` to
  `(clock: Mutable<{ day: number }>)` isn't an error, so check that the caller expects the change.
  TypeScript does reject a read-only array, map, or set there.
- It doesn't check a parameter whose type is inferred, such as a callback's.
- It doesn't run on `.svelte` files, because no type-aware rule does.
- It accepts the types in the config's `allow` list by name, wherever they come from. The list
  includes every browser type, so it skips a project type that shares a browser type's name, such as
  `Range` in `src/lib/engine/mark-random.ts`. Check that such a type is read-only yourself.

`eslint/require-unicode-regexp` accepts the `u` or `v` flag. Write `u`, which every supported
browser has; use `v` only for a pattern that needs its set operations, as
`tests/localization/allowed-latin.ts` does. With `i`, both flags also match `ſ` as `s` & the Kelvin
sign as `k`.

`oxc/no-map-spread` flags a `map` callback that copies each object with a spread. Don't take its
suggested fix, `Object.assign(item, …)`, unless the callback just created `item`: on tracker data or
progress, it changes the object every other reader shares. Name the fields the result needs, or
build the list in a loop.

`promise/avoid-new` bans `new Promise(…)`. Use `Promise.withResolvers` in tests & scripts. App code
runs in browsers that may lack it, so use `createDeferred` in `src/lib/utils/deferred.ts` there.

`eslint/prefer-named-capture-group` wants every capture named, as in `/v(?<version>\d+)/u`, and
`(?:…)` for a group that only holds alternatives or a repeat. The name documents the pattern.
Reading a capture by position, as in `match[1]`, is fine: TypeScript doesn't check group names, so
`match.groups` adds a check that can't fail & no safety.

`vitest/valid-expect` allows one argument, so put what a failing loop should name in the compared
value: `expect([key, total]).toStrictEqual([key, 3])`. `vitest/prefer-lowercase-title` applies to
`describe`, too; write a component's name as `<SearchResults>`.

`vitest/no-hooks` allows `beforeEach` & `afterEach`. Instead of `beforeAll`, load shared read-only
data with a top-level `await`, or build it in a helper that keeps its first result.

`eslint/capitalized-comments` skips a comment that starts with a backtick, so put a leading path,
file name, or identifier in backticks. Reword a comment that starts with a lowercase tool name, such
as pnpm, instead of letting the automatic fix write “Pnpm”.

`eslint/no-await-in-loop` is on everywhere except Playwright specs, whose awaits drive one page
through ordered steps. Elsewhere, an intentionally sequential loop carries a disable comment naming
why.

#### Ignore comments

Ignore comments follow the tool that owns the rule. Use
`// oxlint-disable-next-line <rule> -- reason` for oxlint rules and
`// eslint-disable-next-line svelte/<rule> -- reason` (or the `<!-- eslint-disable ... -->` form in
templates) for ESLint rules. Each linter reads only its own comments, & reports one that no longer
suppresses anything as an error. In `.svelte.ts` files, every rule is oxlint's, including
`svelte/*`. For ShellCheck, put `# shellcheck disable=SC<code> # reason` on the line above the
finding.

### Full local matrix

[Full verification](agent-verification.md#full-verification) says when to run `pnpm run verify` &
which flags it takes. It stops on the first failure.

The browser steps reuse the production build from the matrix via `PLAYWRIGHT_SKIP_BUILD=true`, so
`--browser` & `--all` build once. Standalone browser commands still build by default.

For a component change, run the journey for its route instead of the whole browser matrix:

```sh
pnpm exec playwright test tests/accessibility/routes.spec.ts --grep 'Villagers hydrates'
```

Replace `Villagers` with the route name from `tests/accessibility/routes.ts`. This checks hydration,
landmarks, light-mode axe, & dark-mode contrast on that route. Run the relevant interaction test
from `tests/accessibility/states.spec.ts` too when changing stateful behavior. If this checkout
already has a current production build, prefix the focused command with
`PLAYWRIGHT_SKIP_BUILD=true`; rebuild after app changes to avoid testing stale output.

Pipeline parser, evaluator, extractor, & shared data-contract changes must additionally pass
`pnpm run test:pipeline:assets` (or `pnpm run verify -- --assets`) and the pipeline run described in
§4. Those are local-only because CI has no game assets.

### Documentation-only changes

Changes that touch only `.md` files, comments, or non-executable content need only
`pnpm run lint:fix && pnpm run lint`. `pnpm run prepare` generates `.svelte-kit/tsconfig.json`; if
oxlint reports it missing (lifecycle scripts skipped), run `pnpm exec svelte-kit sync` first.

### Required branch/PR delivery check before handoff

Before reporting task completion, confirm your commits are on the branch that backs the target PR:

```sh
git branch --show-current
git branch -vv
```

- Ensure `git branch --show-current` matches the PR branch name.
- Ensure `git branch -vv` shows that branch tracking the expected `origin/<branch>`.
- Push through the agent delivery mechanism (for example, Copilot cloud runs push with their
  `report_progress` tool; elsewhere use `git push`) after committing, then verify the branch is
  clean with `git status --short`.

### Force-push only over the commit you expect

After rebasing a pushed branch, name the remote commit you expect to replace:

```sh
git push --force-with-lease=<branch>:<full-sha-you-last-saw> origin <branch>
```

A bare `--force-with-lease` compares against your local `origin/<branch>`, so any fetch after
someone else's push makes the lease pass and silently discards their commit. That happened on a PR
the maintainer had pushed to while an agent was rebasing it. Take the SHA from the PR (for example
`gh pr view <n> --json headRefOid`) before rebasing. If the push is rejected, the branch moved: stop
and report rather than fetching and retrying. Never use plain `--force`.

### Set work aside without the shared stash

Linked worktrees share one `refs/stash`, so stash indexes and the default `stash@{0}` point at
whichever session stashed last. A bare `git stash apply` once restored a concurrent session's patch
into the wrong worktree (#597). Set work aside with a temporary commit instead:

```sh
git add -A && git commit -m "WIP: set aside" --no-verify
git reset --soft HEAD~1   # when resuming
```

If you must stash, give the entry a unique message, record its commit ID immediately, and address it
only by that ID:

```sh
git stash push -u -m "<unique-tag>"
git stash list --format='%H %gs' | grep '<unique-tag>'
git stash show --stat <sha>   # confirm the file set before applying
git stash apply <sha>
```

Never use bare `pop`, `apply`, or `drop`. To drop the entry afterward, re-find its current
`stash@{n}` by tag first, since other sessions shift the indexes.

### Preview from a worktree

The Claude Code desktop app resolves `.claude/launch.json` & the named server's working directory
against the session's original folder, not the checkout the agent is working in (#82). Calling
`preview_start` with `name: "dev"` therefore serves the wrong code in two cases:

- A subagent spawned with `isolation: "worktree"` gets the orchestrator's checkout, since subagents
  share the session's folder.
- A session that started in the main checkout and moved into a `.worktrees/<branch>` worktree
  (created by `pnpm run worktree:new`) gets the main checkout.

The preview loads & looks healthy either way, so a visual check passes against code the branch never
changed. Any agent previewing from a worktree starts its own dev server instead:

1. From the worktree, start Vite in the background on a port no other session uses
   (`pnpm exec vite dev --port 5180 --strictPort`; pick another port if it's taken).
2. Open it with `preview_start` and a `url` (`http://localhost:5180`), never a `name`.
3. Before checking anything, unregister stale service workers. Dev servers don’t register workers;
   local builds & deployed previews do. A worker previously registered on the same origin can still
   serve its cached pages, including the offline fallback. Run this in the page with
   `javascript_tool`, then reload:

   ```js
   for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister();
   ```

4. Confirm the server serves the worktree's code. Vite dev serves source modules by path, so pick a
   file the branch changed (`git diff --name-only $(git merge-base origin/main HEAD)` lists tracked
   changes, including uncommitted ones; `git ls-files --others --exclude-standard` lists new files)
   & a fragment only the branch has. The `?raw` suffix returns the file as written rather than
   compiled, as a JS string, so choose a fragment without quotes or backslashes:

   ```js
   (await (await fetch("/src/<changed-file>?raw")).text()).includes("<branch-only fragment>");
   ```

   If it returns `false`, the preview is serving another checkout; stop it & recheck step 1.

5. Stop the server when the check is done.

### Attach visual evidence & prototype code

Use `--attach` when adding screenshots to GitHub CLI-created issues, pull requests, or pull-request
comments. The flag can be repeated. Reference each file where the image should appear. GitHub CLI
replaces the path with the uploaded asset URL. Unreferenced attachments go at the end, so include
all attachment paths in issue bodies & comments that end with an `Agent:` signature.

```markdown
## Screenshots

![Desktop tracker view](./desktop.png) ![Mobile tracker view](./mobile.png)
```

```sh
gh pr create --body-file body.md --attach ./desktop.png --attach ./mobile.png
```

Keep useful prototype code available to reviewers in a collapsed `<details>` element:

````markdown
<details>
<summary>Prototype implementation</summary>

```ts
// Relevant prototype excerpt.
```

</details>
````

### Clean merged local branches & worktrees

Run the cleanup helper from any checkout to preview eligible removals:

```sh
pnpm run worktree:cleanup
```

Run `pnpm run worktree:cleanup:apply` only after reviewing the preview.
`scripts/cleanup-worktrees.sh` removes a linked worktree when all of these hold:

- it isn’t locked, the primary checkout, or the worktree the helper runs from,
- it doesn’t hold another worktree (a nested one lives in an ignored folder that removal would
  delete),
- it has no uncommitted or untracked changes,
- its ignored files are only links, build & dependency output, Claude Code’s copied
  `.claude/settings.local.json`, or unchanged copies of the primary checkout’s files,
- nothing in it changed in the last two hours (`MISTRIA_CLEANUP_IDLE_MINUTES` overrides that),
- its branch’s most recent same-repository pull request is merged or closed.

Removal deletes the ignored files that the fourth condition allows, such as `node_modules/`. A
worktree with any other ignored file, such as an edited `.env`, stays & the preview names the file.
`git worktree remove` still refuses anything Git considers unsafe, and a failed removal makes the
helper exit nonzero. The helper deletes the local branch too, but only when its tip is the pull
request’s head commit, so unpushed commits survive. It then prunes registrations whose folders are
gone, such as Codex worktrees under a cleared `/tmp`.

The same command also previews or deletes local branches without a worktree. A branch qualifies
after the same idle period, measured from its tip commit or latest reflog entry, whichever is newer.
The branch sweep keeps `main`, `next`, & branches with any open same-repository PR. For other
branches, the tip must meet one of these conditions:

- It’s reachable from a freshly fetched `origin` branch. The same branch name on `origin` counts
  only if the local branch’s latest same-repository PR is merged or closed.
- It exactly matches a merged or closed same-repository PR’s head.
- It’s an ancestor of a merged same-repository PR’s head. The helper fetches missing merged PR heads
  when the server still advertises them, so this check also works for squash merges.

To keep a branch & its worktree for manual cleanup, run
`git config branch.<branch>.mistria-keep true`. Clear the setting with
`git config --unset branch.<branch>.mistria-keep`.

### Automatic housekeeping

An hourly macOS job cleans up worktrees & local branches. `pnpm run housekeeping:install`, run from
the primary checkout, installs a launchd agent that runs `scripts/housekeeping.sh` hourly, which
runs the cleanup helper above with `--apply`. It needs only `git` & `gh`, whose directories the
agent's `PATH` records. It logs to `~/Library/Logs/mistria-housekeeping.log` and holds a lock so
overlapping runs skip. Remove it with `pnpm run housekeeping:install -- --uninstall`.

---

## 6. Troubleshooting & Recovery Steps

Production service-worker behavior has a separate browser verification procedure in
[the PWA verification guide](pwa-verification.md). Run `pnpm run test:pwa` when changing caching,
offline fallback, registration, or activation behavior.

### `svelte-check` Reports Missing or Outdated SvelteKit Types

- **Symptom**: Type errors on `$app/*` imports or route data after pulling changes or altering
  routes.
- **Recovery**: Run `pnpm run check` (or `pnpm exec svelte-kit sync`), which generates
  `.svelte-kit/tsconfig.json` and syncs types before type-checking.

### Missing `pipeline/input/` Assets During Pipeline Execution

- **Symptom**: Pipeline command fails with missing directory errors for game assets.
- **Recovery**: Symlink the read-only asset folder from the primary repository checkout:
  ```sh
  ln -s /path/to/main/repo/pipeline/input pipeline/input
  ```

### Out-of-Sync Generated Data (`tracker-data.json`)

- **Symptom**: App UI displays stale item fields after pipeline extractor logic updates.
- **Recovery**: Run the pipeline with local game assets to regenerate the target dataset:
  ```sh
  pnpm run pipeline:assets
  ```
  Review `git diff src/lib/data/tracker-data.json` to verify schema and data accuracy.

### Git Hook Permission or Execution Failures in Worktrees

- **Symptom**: Pre-commit hooks fail or block commits inside isolated worktree environments.
- **Recovery**: Prefer fixing hook execution. If a Git hook must be bypassed
  (`git commit --no-verify`), first run `pnpm run lint:fix` & the focused checks from §5 and confirm
  clean exit status. Keep the required attribution trailer. CI still runs the full matrix on the PR.
  This does not authorize bypassing a refused harness edit or weakening an approval policy.

### CI Doesn't Start on a New PR

- **Symptom**: A newly opened PR shows other workflows, such as “Guarded paths”, but no “CI” run
  exists and the PR stays blocked.
- **Cause**: Unconfirmed. On #622–#625, opened within minutes of each other, GitHub started the
  other workflows for the `opened` event but not `ci.yml` (#626).
- **Recovery**: Push an empty commit; its `synchronize` event starts CI.
  ```sh
  gh run list --workflow ci.yml --branch "$(git branch --show-current)" --limit 1
  git commit --allow-empty -m "Retrigger CI" -m "Co-Authored-By: <your agent trailer>" && git push
  ```

### Missing Husky Hooks After Worktree Setup

- **Symptom**: Pre-commit hooks are absent in a fresh worktree — commits pass without lint or
  formatting checks running.
- **Cause**: Lifecycle scripts (including `prepare`) may be disabled or skipped in some
  environments. `core.hooksPath` is stored in the shared `.git/config` and may already be set by
  another worktree, but the `.husky/_` directory that Husky generates is worktree-local and will be
  absent until `prepare` is run. For a new clone, configure the shared path first using
  [machine setup](machine-setup.md#git-hooks).
- **Recovery**: Run `pnpm run prepare` from within the worktree directory after installation:
  ```sh
  pnpm run prepare
  ```
  Verify that `core.hooksPath` points to the expected hook directory and that its Husky wrapper
  exists. For the recommended relative path:
  ```sh
  git config --get core.hooksPath   # should print .husky/_
  ls .husky/_/pre-commit            # should exist
  ```

### Worktrees & Verification on Windows

`worktree:new`, `scripts/setup-worktree.ts`, & `verify` are Node scripts (`scripts/*.ts`), so
Windows runs them without a shell. The earlier Bash versions failed there (#353): from `cmd.exe`,
`bash` can resolve to WSL, whose Git records a `/mnt/c/...` gitdir that Git for Windows reports as
prunable and whose launcher can outlive `verify`'s child without returning its exit status, while
Git Bash's `ln -s` copies or fails instead of linking.

- **Links**: setup links `pipeline/input/` & each `.worktreeinclude` entry that exists in the main
  checkout and skips the rest. On Windows, directories become junctions, which need neither
  administrator rights nor Developer Mode. Files become symlinks where Windows allows them and hard
  links otherwise; an editor that saves by replacing the file breaks a hard link, so edit `.env` in
  the main checkout.
- **Leftover junctions**: Git for Windows' `git worktree remove` unregisters a worktree but leaves
  its junctions behind, and without `git config --global core.longpaths true` it stops with
  `Filename too long` inside `node_modules`. Delete the leftover directory with
  `node -e "require('fs').rmSync(process.argv[1], { recursive: true, force: true })" <path>`, which
  unlinks a junction without following it, rather than a tool that might recurse into the target.
- **Restricted PowerShell**: if the execution policy blocks `pnpm.ps1`, run `pnpm.cmd` instead (for
  example `pnpm.cmd run verify`) or use Git Bash.
- **Inline scripts**: pnpm's Windows shim rejects quoted inline code, so `pnpm exec node -e "…"`
  fails with `batch file arguments are invalid`. Write the script to a file and run
  `pnpm exec node <file>` instead.
- **Phantom modifications**: a checkout whose index predates `* text=auto eol=lf` caches CRLF file
  sizes, so after a formatter touches a file `git status` can show it modified while `git diff` is
  empty & `git update-index --refresh` cannot clear it. Run `git add --renormalize .` once (it
  changes no blobs), or clone fresh.
