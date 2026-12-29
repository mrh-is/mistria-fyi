import { join } from "node:path";
import { defineConfig } from "oxlint";

import rootConfig from "../../oxlint.config.ts";

export default defineConfig({
  // Plugin names resolve from this package, which has its own copy of perfectionist. The editor &
  // the pre-commit hook load this config beside the root one, and Oxlint rejects two copies of a
  // plugin, so load the root's.
  extends: [
    {
      ...rootConfig,
      jsPlugins: rootConfig.jsPlugins.map((plugin) =>
        join(import.meta.dirname, "../../node_modules", plugin),
      ),
    },
  ],
  overrides: [
    {
      // The root config's `scripts/` overrides don't match paths relative to this package.
      files: ["*.ts"],
      rules: {
        "import/no-nodejs-modules": "off",
        "no-console": "off",
        "node/no-sync": "off",
        "typescript/no-unnecessary-condition": "off",
        "typescript/no-unsafe-type-assertion": "off",
      },
    },
  ],
});
