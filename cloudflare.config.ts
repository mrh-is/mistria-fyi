import { bindings, defineConfig } from "cf/config";

/**
 * The site's Worker: static assets plus a Worker script for `/api/*`. The adapter adds the entry
 * point. `cf deploy` evaluates this for production, and `cf previews deploy` for a branch's Preview
 * (`isPreview`). The sync relay is a separate Worker, configured in `relay/wrangler.toml`.
 */
export default defineConfig(({ isPreview }) => ({
  worker: {
    assets: {
      // An unknown URL gets the adapter's static `404.html`, as it did on Pages.
      notFoundHandling: "404-page",
      // Every page is prerendered, so only the API needs the script.
      runWorkerFirst: ["/api/*"],
    },
    compatibilityDate: "2026-10-19",
    compatibilityFlags: ["nodejs_compat"],
    // Previews are public and run feedback as a dry run, so they get no production data or App
    // credentials. A production deploy fails while one of its secrets is unset.
    env: isPreview
      ? {}
      : {
          FEEDBACK_EMAIL_STORE: bindings.kv({ id: "f5baf1121c7342eda70e9dc600c21565" }),
          // These identify the feedback App & its installation. Neither works without the private key.
          GITHUB_APP_ID: bindings.text("5498450"),
          GITHUB_APP_INSTALLATION_ID: bindings.text("175919941"),
          GITHUB_APP_PRIVATE_KEY: bindings.secret(),
          TURNSTILE_SECRET_KEY: bindings.secret(),
        },
    name: "mistria-fyi",
    // Stored logs would record visitors' requests; the privacy page promises none.
    observability: { enabled: false },
    previewUrls: true,
    // Production answers only at mistria.fyi, which the maintainer attaches as a custom domain.
    workersDev: false,
  },
}));
