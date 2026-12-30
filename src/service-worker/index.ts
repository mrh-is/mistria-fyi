import { parseClientVersionMessage } from "#lib/pwa/client-versions.js";
import { fetchStrategy } from "#lib/pwa/service-worker-cache.js";
import { isSkipWaitingRequest } from "#lib/pwa/service-worker-cache/versions.js";

import { ASSET_PATHS, IMMUTABLE_PREFIX, VERSION_PATH } from "./build-files.js";
import { activate, install } from "./lifecycle.js";
import { handleLocales } from "./locales.js";
import { handleClientVersion } from "./old-versions.js";
import { RESPONDERS } from "./responders.js";
import { sw } from "./scope.js";

sw.addEventListener("install", (event) => {
  event.waitUntil(install());
});

sw.addEventListener("message", (event) => {
  // Sent by tabs from releases before #111 when the player accepts the update prompt. This
  // version activates on its own, so the request is only ever early.
  if (isSkipWaitingRequest(event.data)) {
    event.waitUntil(sw.skipWaiting());
    return;
  }
  const clientVersion = parseClientVersionMessage(event.data);
  if (clientVersion === undefined) {
    handleLocales(event);
  } else if (event.source instanceof Client) {
    event.waitUntil(handleClientVersion(event.source.id, clientVersion));
  }
});

sw.addEventListener("activate", (event) => {
  event.waitUntil(activate());
});

sw.addEventListener("fetch", (event) => {
  const strategy = fetchStrategy(event.request, ASSET_PATHS, {
    immutablePrefix: IMMUTABLE_PREFIX,
    origin: sw.location.origin,
    versionPath: VERSION_PATH,
  });
  // Without `respondWith`, the browser fetches the request itself.
  if (strategy) {
    event.respondWith(RESPONDERS[strategy](event));
  }
});
