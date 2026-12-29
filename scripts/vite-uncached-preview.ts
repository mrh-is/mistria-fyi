import type { IncomingMessage } from "node:http";

import type { Plugin } from "vite";

import { hasText } from "#lib/utils/has-text.ts";
import type { Mutable } from "#lib/utils/mutable.js";

/** Makes a request unconditional, so the server answers with the file rather than a 304. */
const dropValidators = (
  request: Mutable<Pick<IncomingMessage, "headers" | "rawHeaders">>,
): void => {
  delete request.headers["if-none-match"];
  const { rawHeaders } = request;
  for (let index = rawHeaders.length - 2; index >= 0; index -= 2) {
    if (rawHeaders[index]?.toLowerCase() === "if-none-match") {
      rawHeaders.splice(index, 2);
    }
  }
};

/**
 * Always serves built files in full from a Playwright preview. The PWA suite simulates a deploy by
 * rewriting the built service worker, but the preview computes every file's ETag once, at startup.
 * The browser's update check would get a 304 for the rewritten file and never see the new version.
 */
const uncachedPreviewPlugin = (env: Readonly<NodeJS.ProcessEnv> = process.env): Plugin => ({
  configurePreviewServer(server) {
    if (!hasText(env.MISTRIA_PREVIEW_PERSIST_DIR)) {
      return;
    }
    server.middlewares.use((request, _response, next) => {
      dropValidators(request);
      next();
    });
  },
  // The Cloudflare plugin's middleware answers every request, so this one has to come first.
  enforce: "pre",
  name: "mistria:uncached-preview",
});

export { dropValidators, uncachedPreviewPlugin };
