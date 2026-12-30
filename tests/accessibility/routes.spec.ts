import type { Page, Response, TestInfo } from "@playwright/test";

import { hasText } from "#lib/utils/has-text.ts";

import { expect, test } from "../browser/test.js";
import { accessibilityRoutes } from "./routes.js";
import {
  HYDRATED_SELECTOR,
  expectResolvedTheme,
  gotoApplication,
  initializeApplication,
} from "./support/application-state.js";
import { analyzeAccessibility, themeSensitiveRules } from "./support/axe.js";
import { criticalWhen } from "./support/tags.js";

const coreRoutes = new Set<string>(["/", "/almanac", "/villagers", "/everything"]);
const headingOverrides: Record<string, string | undefined> = {
  "/": "Mistria Field Guide",
  "/everything": "Everything",
  "/privacy": "Privacy policy",
};

const auditRegressionByRoute: Partial<Record<string, string>> = {
  "/": "c166673 unnamed progress bars, fixed by #155",
  "/mines": "c166673 unlabeled input and contrast violations, fixed by #154 and #155",
  "/villagers": "c166673 unnamed buttons and contrast violations, fixed by #154 and #155",
};

// Production serves its static 404 file for an unknown URL, without loading the app; `error.test.ts`
// covers the app's own error page.
test("retired settings route returns the plain not-found page", async ({ page }) => {
  const response = await page.goto("/en/settings?section=import");

  expect(response?.status()).toBe(404);
  await expect(page).toHaveURL(/\/en\/settings\?section=import$/u);
  await expect(page.getByText("Not Found", { exact: true })).toBeVisible();
});
const verifyHydratedLightRoute = async (
  response: null | Response,
  page: Page,
  route:
    | { readonly name: "About"; readonly path: "/about" }
    | { readonly name: "All categories"; readonly path: "/everything" }
    | { readonly name: "Almanac"; readonly path: "/almanac" }
    | { readonly name: "Animals"; readonly path: "/animals" }
    | { readonly name: "Cosmetics"; readonly path: "/cosmetics" }
    | { readonly name: "Data management"; readonly path: "/data" }
    | { readonly name: "Home"; readonly path: "/" }
    | { readonly name: "Mines"; readonly path: "/mines" }
    | { readonly name: "Museum"; readonly path: "/museum" }
    | { readonly name: "Privacy"; readonly path: "/privacy" }
    | { readonly name: "Quests"; readonly path: "/quests" }
    | { readonly name: "Recipes"; readonly path: "/recipes" }
    | { readonly name: "Renown"; readonly path: "/renown" }
    | { readonly name: "Skills"; readonly path: "/skills" }
    | { readonly name: "Sync your save file"; readonly path: "/sync" }
    | { readonly name: "Villagers"; readonly path: "/villagers" },
) => {
  expect(response?.ok()).toBe(true);
  await expect(page.getByRole("main")).toBeVisible();
  await expect(page.locator(HYDRATED_SELECTOR)).toHaveCount(1);
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  await expect(
    page.getByRole("heading", {
      exact: true,
      level: 1,
      name: headingOverrides[route.path] ?? route.name,
    }),
  ).toBeVisible();
  await expectResolvedTheme(page, "light");
};

const analyzeDarkRoute = async (
  page: Page,
  route:
    | { readonly name: "About"; readonly path: "/about" }
    | { readonly name: "All categories"; readonly path: "/everything" }
    | { readonly name: "Almanac"; readonly path: "/almanac" }
    | { readonly name: "Animals"; readonly path: "/animals" }
    | { readonly name: "Cosmetics"; readonly path: "/cosmetics" }
    | { readonly name: "Data management"; readonly path: "/data" }
    | { readonly name: "Home"; readonly path: "/" }
    | { readonly name: "Mines"; readonly path: "/mines" }
    | { readonly name: "Museum"; readonly path: "/museum" }
    | { readonly name: "Privacy"; readonly path: "/privacy" }
    | { readonly name: "Quests"; readonly path: "/quests" }
    | { readonly name: "Recipes"; readonly path: "/recipes" }
    | { readonly name: "Renown"; readonly path: "/renown" }
    | { readonly name: "Skills"; readonly path: "/skills" }
    | { readonly name: "Sync your save file"; readonly path: "/sync" }
    | { readonly name: "Villagers"; readonly path: "/villagers" },
  testInfo: TestInfo,
) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await expectResolvedTheme(page, "dark");
  await analyzeAccessibility(
    page,
    { route: route.path, state: "initial", theme: "dark" },
    { rules: themeSensitiveRules, testInfo },
  );
};

const openRouteInSystemTheme = async (page: Page, route: (typeof accessibilityRoutes)[number]) => {
  await page.emulateMedia({ colorScheme: "light" });
  await initializeApplication(page, "system");
  return gotoApplication(page, route.path);
};

test.describe("route accessibility journeys", () => {
  for (const route of accessibilityRoutes) {
    test(
      `${route.name} hydrates, exposes landmarks, and passes axe in both themes`,
      criticalWhen(coreRoutes.has(route.path)),
      async ({ page }, testInfo) => {
        // The rendered ledger needs time for both scans after hydration in Linux CI (#694).
        if (route.path === "/almanac") {
          test.setTimeout(60_000);
        }
        const provenance = auditRegressionByRoute[route.path];
        if (hasText(provenance)) {
          testInfo.annotations.push({ description: provenance, type: "audit" });
        }

        const response = await openRouteInSystemTheme(page, route);

        await verifyHydratedLightRoute(response, page, route);
        await analyzeAccessibility(
          page,
          { route: route.path, state: "initial", theme: "light" },
          { testInfo },
        );
        await analyzeDarkRoute(page, route, testInfo);
      },
    );
  }
});
