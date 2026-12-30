import type { CliOptions } from "../cli-options.js";
import { errorMessage } from "../error-message.js";
import { fail } from "../fail.js";
import type { parseFiddle } from "../parse/parse-fiddle.js";
import { checkParseSmoke } from "../parse/parse-smoke.js";

const runParseOnly = (parsed: ReturnType<typeof parseFiddle>, options: CliOptions): void => {
  try {
    checkParseSmoke(parsed, options.parseProfile);
  } catch (error) {
    fail(`  ❌ ${errorMessage(error)}`);
    return;
  }
  console.log(
    `  ✅ Parse-only ${options.parseProfile ? `${options.parseProfile} fixture profile` : "structural smoke test"} passed`,
  );
};

export { runParseOnly };
