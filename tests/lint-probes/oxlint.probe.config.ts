import { defineConfig } from "oxlint";

import rootConfig from "../../oxlint.config.ts";

// The root config ignores this directory so `pnpm run lint` passes; extending it here lints the
// probes with every root rule.
export default defineConfig({ extends: [rootConfig] });
