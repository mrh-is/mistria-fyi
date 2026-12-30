import path from "node:path";

/** The site's Worker in Cloudflare's Build Output, relative to the repository root. */
const WORKER_OUTPUT = path.join(".cloudflare", "output", "v1", "workers", "default");

/** The static files Cloudflare (& `vite preview`) serves, relative to the repository root. */
const ASSETS_OUTPUT = path.join(WORKER_OUTPUT, "assets");

export { ASSETS_OUTPUT, WORKER_OUTPUT };
