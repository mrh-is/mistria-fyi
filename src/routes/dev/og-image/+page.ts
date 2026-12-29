import { pageMetadata } from "#lib/data/page-metadata.js";
import type { RobotsDirective } from "#lib/data/page-metadata.js";

import type { PageLoad } from "./$types";

const _robots: RobotsDirective = "noindex, nofollow";

const load: PageLoad = () => ({
  metadata: pageMetadata({
    description: "Generate the Mistria Field Guide share card during development.",
    robots: _robots,
    title: "Share card",
    toolbar: "hidden",
  }),
});

export { _robots, load };
