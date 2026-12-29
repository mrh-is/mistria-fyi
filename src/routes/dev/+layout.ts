import { dev } from "$app/env";
import { error } from "@sveltejs/kit";

import { HTTP_NOT_FOUND } from "#lib/utils/http-status.js";

import type { LayoutLoad } from "./$types";

// Production builds don't ship these pages, so there is nothing to prerender.
const prerender = false;

/** Development-only tooling pages (fonts, icons, share card) don't exist in production builds. */
const load: LayoutLoad = () => {
  if (!dev) {
    error(HTTP_NOT_FOUND, "Not found");
  }
};

export { load, prerender };
