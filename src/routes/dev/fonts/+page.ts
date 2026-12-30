import { pageMetadata } from "#lib/data/page-metadata.js";
import type { RobotsDirective } from "#lib/data/page-metadata.js";

import type { PageLoad } from "./$types";

const _robots: RobotsDirective = "noindex, nofollow";

const load: PageLoad = () => ({
  metadata: pageMetadata({
    description: "Review per-locale font stacks during Mistria Field Guide development.",
    robots: _robots,
    title: "Fonts",
  }),
});

export { _robots, load };
