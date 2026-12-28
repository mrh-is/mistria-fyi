# Deployment

The site is one Cloudflare Worker, `mistria-fyi`: every page is a static asset, and a script answers
`/api/*`. [Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/) builds & deploys
it from GitHub. The sync relay is a separate Worker; see [relay/README.md](../relay/README.md).

## Configuration

`cloudflare.config.ts` is the source of truth for the Worker: its name, compatibility date, asset
routing, bindings, & required secrets. A setting changed in the dashboard is overwritten by the next
deploy. Two things live only in the dashboard: secret values & the `mistria.fyi` custom domain.

`pnpm run build` writes the Worker & its assets to `.cloudflare/output/`, in Cloudflare’s Build
Output format. `pnpm run preview` serves that output in the Workers runtime, with its `_headers` &
`_redirects`.

## Workers Builds

The Worker’s **Settings → Builds** page has these settings:

| Setting               | Value                         |
| --------------------- | ----------------------------- |
| Git repository        | `mrh-is/mistria-fyi`          |
| Production branch     | `main`                        |
| Build command         | None                          |
| Deploy command        | `pnpm run cloudflare:deploy`  |
| Preview command       | `pnpm run cloudflare:preview` |
| Enable Preview Builds | On                            |

Each command builds first, so a separate build command would build twice. They pass `--prebuilt` to
`cf`, because `cf deploy` can’t build this repository itself: it takes `pnpm-workspace.yaml` as the
root of a multi-project workspace & stops.

A build counts as production only when `WORKERS_CI_BRANCH` is `main` & it isn’t a Preview build. If
the production branch is ever renamed, update `vite.config.ts` &
`scripts/require-production-build.ts` in the same change; otherwise production feedback silently
becomes a dry run. `cloudflare:deploy` refuses to run anywhere else for the same reason, so deploy
by pushing to `main` or retrying the build in the dashboard.

## Previews

Every push to another branch updates that branch’s Preview. Cloudflare comments on the PR with its
URL, `https://<preview-name>-mistria-fyi.<account-subdomain>.workers.dev`. Previews are public, so
they get no KV namespace & no secrets, and feedback runs as a dry run. Feedback also needs the
account’s `workers.dev` subdomain in its Turnstile widget’s hostnames; without it, the widget shows
error 110200. Cloudflare keeps 100 Previews on the free plan, then deletes the one that has gone
longest without a deploy. To delete one yourself, run `pnpm exec cf previews delete <name>`.

## Secrets

Production needs four secrets: `GITHUB_APP_ID`, `GITHUB_APP_INSTALLATION_ID`,
`GITHUB_APP_PRIVATE_KEY`, & `TURNSTILE_SECRET_KEY`. A production deploy fails while one is missing.
Add them in the dashboard under the Worker’s **Settings → Variables and Secrets**, with the type
**Secret**. [Feedback credentials](app-architecture.md#8-feedback-credentials) says where each value
comes from.

## Rollback

Open the Worker’s **Deployments** tab & roll back to the earlier version. Then revert the change on
`main`, because the next push there deploys again. Before rolling back past a storage change, read
the rollback section of [game-version-update-protocol.md](game-version-update-protocol.md).
