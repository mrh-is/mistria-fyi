# Agent task workflow

Read the relevant heading before issue work, commits, or GitHub delivery. Setup mechanics &
troubleshooting live in [development-workflow.md](development-workflow.md). Clear existing
acceptance criteria already authorize the implementation, so don’t reconfirm the session checklist.

## Git identity

Commit as the person who owns the checkout. An agent adds a co-author trailer (see below) instead of
changing the author.

Agent commits may be unsigned where the owner’s signing key is absent, such as in a cloud sandbox.
There, the platform’s own commit identity may sign instead. Never copy a private key into a sandbox
to make signing work.

## Agent attribution

Commit trailers are the durable record of agent authorship. Squash merges preserve them on `main`.
Use the PR body for the change summary, verification, & decisions.

- **Commits:** keep the repository owner’s configured identity as the commit author. Add the agent’s
  standard `Co-Authored-By` trailer to every commit the agent materially wrote. Use a stable
  product-level identity that doesn’t change with each model version, for example:
  - `Co-Authored-By: Claude Code <noreply@anthropic.com>`
  - `Co-Authored-By: Codex <codex@openai.com>`
- **Issues:** end the body with `Agent: <agent-id>`. Use `claude-code` for Claude Code, `codex` for
  Codex, & a stable lowercase product slug for any other agent. Give each issue an issue type (Bug,
  Feature, or Task), an Area field when one fits, a milestone, & an “Acceptance criteria” section
  (or a “Done when” line for investigations). Use the [task](../.github/ISSUE_TEMPLATE/task.md) or
  [bug](../.github/ISSUE_TEMPLATE/bug.md) template. With `gh issue create --body-file`, pass the
  type & milestone explicitly through `--type` & `--milestone`; template defaults don't apply.
  GitHub files a new issue as Backlog; set it to Todo once it’s ready to pick up. List current
  milestones with `gh api repos/mrh-is/mistria-fyi/milestones --jq '.[].title'`. Use the issue’s
  Agent field to identify its active agent. [Issue fields](#issue-fields) has the command that sets
  status, type, Area, & Agent.
- **Issue & PR assignees:** when taking on work, assign the issue & its PR to the GitHub user you
  represent. Check the authenticated account with `gh api user --jq .login`; use
  `gh issue edit <number> --add-assignee @me` & `gh pr edit <number> --add-assignee @me`, or
  `--assignee @me` when creating a PR. The assignee identifies the human responsible. Keep
  assignments current when handing work off.
- **Comments:** end every substantive agent-authored GitHub comment with an `Agent:` line to
  identify its author when several agents take part in one thread.
- **Multiline bodies:** pass a file or stdin with literal line breaks, for example
  `gh issue edit --body-file -`. Don’t embed escaped `\\n` sequences in `--body`, which GitHub
  renders literally. Re-read the published body after creating or editing it.
- **Edits & handoffs:** keep existing attribution. Trailers & `Agent:` lines record who wrote each
  piece.

## Start work

For issue-backed work, read the issue, comments, & relationships with
`gh issue view <number> --json title,body,labels,assignees,comments,blockedBy,parent`. An open
blocker or the `needs decision` label prevents starting. An assignee other than you, the In progress
or In review status, an Agent field value, or an existing implementation PR calls for coordination
unless the user explicitly authorized a handoff. An issue assigned only to you counts as yours. The
command checks open PRs that GitHub lists as closing the issue. Check for existing work that uses a
`Refs` line or another informal reference when reviewing the issue.

```sh
pnpm run start-work issue 123 short-description codex
pnpm run start-work task short-description
pnpm run start-work takeover 456 --current codex
```

- **Issue** prepares `123-short-description` and then claims the issue. It verifies the human
  assignee, the In progress status, & the Agent field for agent work. Pass an Agent option’s name,
  such as `codex` or `claude` (the `Agent:` line in an issue body or comment uses a different
  identifier, such as `claude-code`). Use `human` for work without an agent, which leaves Agent
  empty.
- **Task** prepares an ad hoc branch without looking up or creating an issue. Both new-worktree
  modes branch from freshly fetched `origin/main` and leave the primary checkout alone. Redesign
  work branches from `next` instead; see [The redesign branch](#the-redesign-branch).
- **Takeover** runs in a clean, dedicated linked worktree. It checks out the existing PR branch,
  runs setup, & updates ownership on the PR and its single linked open issue, if any. The command
  recognizes closing references & standalone `Refs #N` lines. Coordinate multi-issue handoffs
  manually. If the command finds no linked issue, it prompts you to check issue ownership manually.

Issue & takeover use the authenticated GitHub account. Pass an expected login as the final argument
when the user specifies one. Proceed directly on an unclaimed issue or an explicit PR takeover. Ask
a human if authentication is unavailable or ownership conflicts.

Use `--current` in place of the slug for an already-branched harness worktree. When dependencies are
absent, run `node scripts/start-work.ts` with the pinned Node instead of `pnpm run start-work`. For
cloud checkouts or harnesses that require separate Git operations, follow
[Worktrees](../AGENTS.md#worktrees). Apply the same claim with `gh issue edit` & read it back with
`gh issue view <number> --json assignees` & `pnpm run issue-fields get <number>` before
implementing. The manual claim is `gh issue edit 123 --add-assignee @me`, then
`pnpm run issue-fields claim 123 codex`.

If claiming fails after setup, the prepared worktree remains. Inspect the issue, then use
`--current` in that worktree if it remains unclaimed. If a takeover fails partway through, inspect
both assignments before retrying the authorized handoff.

## Task sequence

1. **Read the task & resolve open questions.** Follow [Task scope](../AGENTS.md#task-scope) &
   [Start work](#start-work).
2. **Scope the change.** A nontrivial feature without clear acceptance criteria needs three to seven
   acceptance items, each describing a state the finished feature must satisfy.
3. **Prepare the branch & claim the work** using [Start work](#start-work).
4. **Check the baseline** with focused checks.
5. **Understand the contracts.** Before editing, read the affected subsystem, its boundaries, & its
   existing tests.
6. **Test first.** Add or update tests when behavior changes, ideally before the implementation. Run
   focused tests during development (see agent-verification.md).
7. **Verify.** Run `pnpm run lint:fix` before committing. CI runs the full matrix (see
   agent-verification.md).
8. **Deliver.** Commit with the required co-author trailer, push, & open a PR. The PR needs:
   - for issue-backed work, `Closes #N`, or `Refs #N` when the issue needs work after the merge (see
     “Final state” below) or the PR targets `next` (see “The redesign branch” below),
   - a deployment or branch preview URL when available (see “Preview URL” below),
   - `data:diff` output, if the PR regenerates tracker data (see “Tracker data changes” below),
   - the GitHub user you represent as its assignee (`--assignee @me`).

   Open it as a draft or as ready according to “Draft or ready” below.

9. **Monitor CI.** After opening the PR, watch its checks until they pass, whether the PR is a draft
   or ready, so you catch & fix CI failures without the user relaying them (see “CI after ready”
   below). Use whatever PR monitoring the harness offers, such as the `ccd_pr` tools `bind_pr` &
   `set_monitor` in the Claude Code desktop app. Otherwise, run `gh pr checks` periodically. GitHub
   sometimes never starts CI for a PR’s `opened` event. If no “CI” run exists for the head commit a
   few minutes after opening, push an empty commit (see
   [docs/development-workflow.md](development-workflow.md#ci-doesnt-start-on-a-new-pr)).

## Issue triage

### Blockers

A dependency on another issue is a “blocked by” relationship, not a label. GitHub then shows the
blocker on both issues and clears it when the blocker closes, so the dependency can’t go stale.

- **Add:** `gh issue edit <number> --add-blocked-by <other>`, or
  `gh issue create --blocked-by <other>` when filing.
- **Read:** `gh issue view <number> --json blockedBy` lists each blocker & its state. An issue is
  blocked while any of them is open.
- **Remove:** `gh issue edit <number> --remove-blocked-by <other>` when the dependency no longer
  applies.

A blocker outside the tracker, such as waiting on a game release, hardware, or a third party, has no
relationship to record. Leave the issue in Backlog & name the blocker & what would clear it in a
comment. An issue blocked only by other issues keeps its status, usually Todo.

### Issue fields

An issue’s status, type, Area, & Agent are GitHub issue statuses, issue types, & issue fields, not
labels. `gh issue create --type` & `gh issue edit --type` set the type. Nothing in `gh` sets the
rest yet, so `pnpm run issue-fields` does, through GraphQL, & resolves each name to its ID:

```sh
pnpm run issue-fields get 123
pnpm run issue-fields set 123 status=Todo area=UI type=Bug
pnpm run issue-fields claim 123 codex
pnpm run issue-fields release 123
```

- **Statuses:** Backlog, Todo, In progress, In review, Done, Not planned, & Duplicate. GitHub moves
  an issue to In progress or In review when a PR links to it, so don’t set those by hand while a PR
  is open.
- **Clearing:** `name=-` clears a type or field. A status can’t be cleared.
- **Delete the script** when `gh issue edit` can set statuses & fields itself.

`needs decision` stays a label: the status set is fixed, & it has no equivalent. Issues that CI
files, such as the game build watch, arrive as Backlog without an Area, so triage sets those.

### Small-agent tasks

The `delegate: small agent` label marks an issue that Antigravity or Copilot can finish without
judgment calls. It describes the task’s fit, not who owns it, so the usual status & Agent claiming
rules still apply. Claude & Codex add it, unprompted, to any issue they file or triage that meets
every condition below:

- **Specified:** the body names the files to change, and the acceptance criteria are checkable
  states, not goals.
- **Verified by a command:** the body gives the focused test or check that proves it’s done, such as
  `pnpm exec vitest run src/lib/engine/foo.test.ts`.
- **Bounded:** the body says when to stop & report instead of continuing. Typical stop points are a
  needed change to an unlisted file, a failing check that the task didn’t cause, or an acceptance
  item that can’t be met as written.
- **Low risk:** it avoids the high-risk surfaces in
  [agent-verification.md](agent-verification.md#high-risk-surfaces), dependency changes, & design
  judgment, such as new visual direction or English copy.

To delegate one piece of a larger issue, file that piece as a sub-issue
(`gh issue create --parent <number>`) that meets the conditions on its own, and label the sub-issue,
not the parent. When pieces must land in order, link them with “blocked by” relationships. Remove
the label if the task grows past these conditions.

### Friction log

The pinned “Agent friction log” issue collects small frictions that agents work around without being
blocked. One issue covers each month. Find the current one with
`gh issue list --search "Agent friction log in:title" --state open`.

- **What goes there:** a flaky command, a stale or confusing doc, a guard that blocked a harmless
  command, or any other workaround that didn’t stop the task. Product bugs, blockers, & deferred
  review findings still get their own issues.
- **Borderline cases:** a test that fails & then passes on a rerun is friction. It becomes an issue
  when it fails again on rerun, or when it blocks a merge. A stale doc you didn’t fix is friction,
  unless following it would break something; then it’s a bug.
- **Format:** one comment per friction, with “What”, “Workaround”, “Where”, & “Task” lines and the
  `Agent:` line. The log issue’s body has an example.
- **Repeats:** log a friction again even when someone already has. The repeat count is the signal.
- **Handled frictions:** the log issue’s body keeps a “Handled this month” table. Each row names a
  friction & the PR that fixes it, or says why no PR in this repository will. An agent that opens a
  fix for a logged friction adds its row then, so the log never shows a solved problem as open. The
  table has no status column; the PR itself says whether it merged.
- **Recurrences:** before logging a friction that matches a row, check whether your branch has the
  fix. Squash merges end their title with the PR number, so `git log --oneline --grep='(#687)' HEAD`
  prints the fix’s commit when your branch contains it. If it does, add a “Recurred after” line
  naming the fix’s PR; that entry tells the owner the fix didn’t work. A branch cut before the merge
  just logs the friction as usual.
- **Monthly review:** when the month ends, the owner (or an agent the owner asks) tallies the
  comments. Anything logged about three times becomes an issue, linked from the tally. The tally is
  the old log’s closing comment, and a new log issue replaces it. The new log carries over the
  handled rows whose fixes merged in the past month, so a recurrence still has a row to match.

## Recording decisions

Each kind of “why” has one home. Pick the narrowest one that fits:

1. **PR “Decisions” section:** the default. List each choice the change made & its reason, one line
   each, or “None”. It’s tied to the diff, and `git blame` leads back to it.
2. **Code comment:** when the code would look wrong, or tempt a cleanup, without the reason next to
   it.
3. **Living docs** such as [sync.md](sync.md) & [app-architecture.md](app-architecture.md): the
   current design. Edit them in place when the design changes; don’t append a history.
4. **Decision record** in `docs/decisions/`: only when a capable newcomer would propose the rejected
   alternative, so the record’s “Revisit if” section stops the question from being reopened.
   Save-driven sync with no logins is the model case. Expect a handful a year. A record is plain
   Markdown with Context, Decision, Alternatives, & Revisit if sections, and no metadata header.

Most changes need only the first. A decision record that would merely log a choice belongs in the PR
instead. See [the decision on decision records](decisions/2026-11-02-agents-report-less.md).

## Docs sweep

Docs drift between sweeps, so repeat this one when agent guidance has grown noticeably or during a
project review. File it as one issue, with the findings as its acceptance criteria.

1. **Find repeated rules.** Compare `AGENTS.md`, `docs/agent-*.md`, &
   `docs/development-workflow.md`. Each procedural rule keeps one home, and other mentions link to
   it.
2. **Check references.** Look for closed issues described as tracking something, private issues no
   reader can open, renamed headings, & moved paths.
3. **Replace copies with links.** A number, a string, or a list copied from code goes stale. Point
   to the constant or the file instead. For example, `docs/sync-setup.md` names the sync components
   instead of repeating their text.
4. **Compare docs with their tools.** A command in a doc should match what the tool expects, such as
   `scripts/machine-doctor.ts` for browser installs.
5. **Remove what nothing uses.** Search for inbound links to each doc. Delete a doc with none unless
   a reader would still look for it, because Git history keeps the old text.
6. **Verify.** Run `pnpm exec vitest run --project node tests/doc-paths.test.ts`, then the docs-only
   checks.

## Pull request details

### Preview URL

Each branch has a Preview at `https://<preview-slug>-mistria-fyi.michael-helmbrecht.workers.dev`.
Copy its URL to the “Preview” line of the PR body once the “Workers Builds” check passes, and open
it first to confirm it works.

Cloudflare’s PR comment may leave the URL out. For a short branch name such as
`768-cloudflare-workers`, the slug is the branch name. For any other name, copy `preview_urls` from
the end of the build log, which the check links to; Cloudflare doesn’t document how it shortens long
names. Omit the line when there is no Preview. [deployment.md](deployment.md#previews) says what a
Preview can & can’t do.

### Tracker data changes

A PR that regenerates `tracker-data.json` includes `pnpm run data:diff` output in its description.
Put the full listing in a collapsed `<details>` block. When the listing is long, include its summary
line & the representative changes instead.

### Draft or ready

A PR’s draft state & its CI status are separate signals. The draft state is the agent’s judgment: a
draft isn’t ready for human review, and a ready PR is one the agent would merge if CI passes. CI
reports its own verdict. The maintainer reviews & merges only PRs that are both ready & passing, and
agents don’t merge PRs.

Open the PR as a draft (`gh pr create --draft`) whenever anything still stands between it and human
review:

- an unfinished manual step, such as an upload, a login, or a data regeneration,
- an unanswered question,
- a known gap,
- a pending agent review.

Mark it ready (`gh pr ready`) as soon as nothing on that list remains. Don’t wait for CI. A pending
or failing run doesn’t keep a PR in draft, because catching those problems is CI’s job. The
exception is a failure that reveals a gap, which goes on the list above. If a new gap appears,
convert the PR back with `gh pr ready --undo`.

### Who marks ready

The agent that finishes the last step before human review marks the PR ready:

- **Review the implementing agent requested:** this covers a fresh-context subagent, another model,
  or a review command (see [Review selection](agent-verification.md#review-selection)). The
  implementing agent posts the result, resolves the findings, & marks the PR ready.
- **Review from a separate session:** the reviewing agent marks the PR ready if no blocking findings
  remain. Otherwise, the PR stays a draft, and the implementing agent resolves the findings & marks
  it ready, unless the fixes need another review.
- **Maintainer as reviewer:** when the maintainer is the chosen reviewer for a high-risk PR, the
  implementing agent marks it ready once the rest of the list is clear.

A finding is blocking until it has a disposition under
[Review records](agent-verification.md#review-records).

### CI after ready

Marking a PR ready doesn’t end the implementing agent’s ownership, even when a reviewing agent
marked it. The agent owns CI until it passes, because the maintainer’s queue leaves out ready PRs
that are failing, and nobody else will notice one. If your session has to end first, name the PR in
your final report.

When you push to a ready PR, for CI or any other reason, the kind of change decides its state:

- **Mechanical change:** the PR stays ready for a change such as lint, formatting, a clean conflict
  resolution, or a test fix that leaves the assertions the same.
- **Substantive change:** when the change alters behavior or reveals a gap, convert the PR to a
  draft. “Who marks ready” applies again, with a review scoped to the change, and that review
  doesn’t count as the one re-review. A PR with the maintainer as reviewer returns to ready once the
  change is in.

A failure you can’t fix, such as one also failing on `main`, doesn’t change the PR’s state. Report
it on the PR & file an issue for it.

The implementing agent also resolves merge conflicts while its session is active. After that, the
maintainer asks for a fix.

### Final state

“Ready” means ready to merge once CI passes, so cleanup happens before a PR is marked ready. The
maintainer merges on GitHub, and an agent may get no moment to fix anything afterward.

- **PR body:** before `gh pr ready`, rewrite the body so it describes the final state of the change.
  Remove anything that only held true while the work was in progress, such as “the PR remains a
  draft” or a request for a check that has since finished. When a separate session will review the
  PR, the implementing agent does this before requesting that review. The reviewing agent leaves the
  PR a draft if the body is stale.
- **Post-merge work:** when an issue’s acceptance criteria include anything that can happen only
  after the merge, such as a production check, reference that issue with `Refs #N`, not `Closes #N`.
  `Closes` would close the issue with the item still unchecked. Whoever finishes the item closes the
  issue.

### The redesign branch

The field guide redesign (#477) collects on a long-lived `next` branch, which deploys to
`https://next.mistria.fyi`. It merges into `main` once, as a single squash, when the redesign ships.
Issues in the “Field guide redesign” milestone that change the app belong on `next`.

- **Branch from `next`:** run `pnpm run worktree:new <number>-<slug> next`, then claim the issue
  with `pnpm run start-work issue <number> --current` inside the new worktree. A harness-created
  worktree starts from `main`, so rebase its branch onto `origin/next` before the first commit. Open
  the PR with `gh pr create --base next`.
- **Use `Refs #N`, not `Closes #N`:** GitHub acts on closing keywords only in PRs into the default
  branch. After the PR merges into `next`, close the issue by hand with a comment that links the PR.
  The final PR into `main` lists every redesign issue it ships.
- **Fixes go to `main`:** engine, pipeline, data, & bug fixes land on `main` as usual, even when the
  redesign needs them. Engine work that the redesign depends on can land on `main` first with no UI
  change, which keeps `next`’s diff to the interface.
- **Merge `main` into `next` often,** after each data or engine PR at least. Open the merge as a PR
  into `next` so CI runs on it, and resolve conflicts in favor of `next`’s interface & `main`’s
  logic.
- **The first merge from `main` after #768 moves the preview:** Cloudflare Pages serves
  `next.mistria.fyi`, and it can’t build a branch that has the Workers configuration. From then on,
  use the branch’s [Preview](deployment.md#previews). It’s a new origin, so testers bring their
  progress over with a backup.
- **The preview is a separate origin:** `next.mistria.fyi` has its own localStorage, so testers
  start empty and move progress over with a backup. Sync pairing doesn’t work there, because the
  relay accepts Turnstile tokens only from `mistria.fyi`, and follow links point to production.
- **Storage changes still migrate:** a schema change on `next` needs a migration & compatibility
  tests from `main`’s current schema, because the final merge upgrades real players’ data.
- **Retire `next` after the squash:** delete the branch once it ships, and this section with it,
  because later merges between the two branches would conflict.

### Release versions

Production builds derive their application version from Git commit metadata, which is deterministic.
`package.json`’s version & Git version tags are intentional product-release metadata. Don’t change
or create them unless the task explicitly cuts a release, and ask the user to approve the release
version first.

## Evidence attachments

- A PR under the visual review gate must attach its verification screenshots; attaching isn’t
  optional. When the change alters existing UI, prefer a before & after pair of the same state. A PR
  that meets a [visual exemption](agent-verification.md#visual-exemptions) attaches none.
- Attach screenshots with GitHub CLI’s `--attach` flag. Reference each file where it belongs in the
  body.
- Put useful prototype code in a collapsed `<details>` element.
- The [development workflow](development-workflow.md#attach-visual-evidence--prototype-code) has the
  exact syntax & examples.
