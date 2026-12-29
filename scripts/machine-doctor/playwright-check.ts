import { dirname, join } from "node:path";

import { hasText } from "#lib/utils/has-text.ts";
import { arrayOf, object, parseJson, string } from "#scripts/lib/check-json";
import type { CheckResult, Environment } from "#scripts/machine-doctor/check";
import { check } from "#scripts/machine-doctor/check";

interface BrowserList {
  readonly browsers: readonly { readonly name: string; readonly revision: string }[];
}

const browserList = object<BrowserList>({
  browsers: arrayOf(object<BrowserList["browsers"][number]>({ name: string, revision: string })),
});

const playwrightCacheDirectory = (machine: Environment): string => {
  const override = machine.env.PLAYWRIGHT_BROWSERS_PATH;
  if (hasText(override) && override !== "0") {
    return override;
  }
  if (machine.platform === "win32") {
    return join(
      machine.env.LOCALAPPDATA ?? join(machine.home, "AppData", "Local"),
      "ms-playwright",
    );
  }
  return machine.platform === "darwin"
    ? join(machine.home, "Library", "Caches", "ms-playwright")
    : join(machine.home, ".cache", "ms-playwright");
};

// The suites run Desktop Chrome only; headless runs launch the separate headless shell.
const PLAYWRIGHT_BROWSERS = ["chromium", "chromium-headless-shell"];

/**
 * The folder of the playwright-core that `@playwright/test` runs, or undefined before
 * `pnpm install`. pnpm links each package's dependencies beside its real folder, so the chain from
 * `@playwright/test` through `playwright` reaches it.
 */
const playwrightCoreFolder = (machine: Environment): string | undefined => {
  const test = machine.realpath(join(machine.root, "node_modules", "@playwright/test"));
  const modules = test === undefined ? undefined : dirname(dirname(test));
  const playwright =
    modules === undefined ? undefined : machine.realpath(join(modules, "playwright"));
  return playwright === undefined
    ? undefined
    : machine.realpath(join(dirname(playwright), "playwright-core"));
};

/** The browser revisions the installed playwright-core expects, from its browsers.json. */
const playwrightRevisions = (machine: Environment): Map<string, string> | undefined => {
  const folder = playwrightCoreFolder(machine);
  if (folder === undefined) {
    return undefined;
  }
  try {
    const text = machine.read(join(folder, "browsers.json"));
    const { browsers } = parseJson(text ?? "", "browsers.json", browserList);
    return new Map(browsers.map(({ name, revision }) => [name, revision]));
  } catch {
    return undefined;
  }
};

const checkPlaywright = (machine: Environment): CheckResult => {
  const directory = playwrightCacheDirectory(machine);
  const revisions = playwrightRevisions(machine);
  // Cache folders join an underscored name & revision, such as chromium_headless_shell-1243.
  const folders = PLAYWRIGHT_BROWSERS.map(
    (browser) => `${browser.replaceAll("-", "_")}-${revisions?.get(browser) ?? "*"}`,
  );
  const installed = machine.list(directory);
  const absent = folders.filter((folder) =>
    folder.endsWith("-*")
      ? !installed.some((entry) => entry.startsWith(folder.slice(0, -1)))
      : !installed.includes(folder),
  );
  const unchecked = revisions === undefined ? "; revisions unchecked until pnpm install" : "";
  return absent.length === 0
    ? check("playwright", "Playwright browsers", {
        detail: `${folders.join(", ")} in ${directory}${unchecked}`,
        status: "ok",
      })
    : check("playwright", "Playwright browsers", {
        detail: `${absent.join(", ")} not found in ${directory}`,
        fix: "pnpm exec playwright install chromium",
        status: "missing",
      });
};

export { checkPlaywright, playwrightCacheDirectory, playwrightRevisions };
