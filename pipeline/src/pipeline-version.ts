import { hasText } from "#lib/utils/has-text.js";

import type { CliOptions } from "./cli-options.js";
import { optionalString, tableAt } from "./data-shapes.js";
import { fail } from "./fail.js";
import { readCommittedGameVersion } from "./parse/asset-input.js";
import { readInstalledGameVersion, resolveAssetsZipPath } from "./parse/assets-zip.js";
import type { ParsedGameData } from "./parse/parse-fiddle.js";
import { OUTPUT_FILE } from "./pipeline-output.js";

const resolvePipelineVersion = (
  options: CliOptions,
  assetsDir: string,
  fiddle: ParsedGameData,
): string | undefined => {
  const misc = tableAt(fiddle, "misc");
  const version =
    options.version ??
    optionalString(misc, "version") ??
    readInstalledGameVersion(resolveAssetsZipPath(assetsDir));
  if (!hasText(version)) {
    const committedVersion = readCommittedGameVersion();
    fail(
      "❌ No game version found. Pass --version=X.Y.Z (or --version=current) or ensure misc.version exists.",
      ...(hasText(committedVersion)
        ? [`  The committed ${OUTPUT_FILE} was generated from ${committedVersion}.`]
        : []),
    );
    return;
  }
  return version;
};

export { resolvePipelineVersion };
