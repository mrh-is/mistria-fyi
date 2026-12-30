import { AxeBuilder } from "@axe-core/playwright";
import type { Page, TestInfo } from "@playwright/test";
import type { AxeResults } from "axe-core";

import { hasText } from "../../../src/lib/utils/has-text.js";
import { waitForRendering } from "./application-state.js";
import { flattenAxeViolations, formatAxeFailures } from "./violations.js";
import type { AxeAssessment, AxeException, AxeFinding, AxeRunContext } from "./violations.js";

const failingImpacts = new Set(["critical", "serious"]);

// Within our WCAG tags, color-contrast is the rule whose result changes with the theme.
// Focus visibility still needs the real keyboard/style checks in keyboard & preferences specs;
// axe has no WCAG-tagged focus-visible rule that can replace those checks.
const themeSensitiveRules = ["color-contrast"];

const axeExceptions: AxeException[] = [];

interface AxeRunOptions {
  rules?: string[];
  testInfo?: TestInfo;
}
const requirePassingAccessibilityAssessment = (assessment: AxeAssessment) => {
  if (assessment.staleExceptions.length > 0) {
    throw new Error(
      `Remove stale axe exceptions:\n${JSON.stringify(assessment.staleExceptions, undefined, 2)}`,
    );
  }
  if (assessment.failures.length > 0) {
    throw new Error(`Accessibility violations:\n\n${formatAxeFailures(assessment)}`);
  }
};

const runAxe = async (
  page: Page,
  include: string | undefined,
  rules: string[] | undefined,
): Promise<AxeResults> => {
  const builder = new AxeBuilder({ page });
  if (hasText(include)) {
    builder.include(include);
  }
  if (page.frames().length === 1) {
    // Finish single-frame scans in the page so axe can trim passing nodes before transfer.
    // The default scan collects results across frames, including cross-origin frames.
    builder.options({ resultTypes: ["violations", "incomplete"] }).setLegacyMode();
  }
  if (rules) {
    builder.withRules(rules);
  } else {
    builder.withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]);
  }
  return builder.analyze();
};

const analyzeAccessibility = async (
  page: Page,
  { include, ...context }: { include?: string } & AxeRunContext,
  { testInfo, rules }: AxeRunOptions = {},
): Promise<AxeAssessment> => {
  await waitForRendering(page);
  const results = await runAxe(page, include, rules);
  const assessment = assessAxeResults(results, context);

  if (testInfo) {
    await testInfo.attach(`axe-${context.theme}-${context.state}`, {
      body: Buffer.from(JSON.stringify(results, undefined, 2)),
      contentType: "application/json",
    });
  }
  requirePassingAccessibilityAssessment(assessment);

  return assessment;
};

const assessAxeResults = (
  results: AxeResults,
  context: AxeRunContext,
  exceptions: AxeException[] = axeExceptions,
): AxeAssessment => {
  validateAxeExceptions(exceptions);
  const reported = flattenAxeViolations(results.violations, context);
  const applicableExceptions = exceptions.filter(
    (exception) =>
      exception.route === context.route &&
      exception.state === context.state &&
      exception.theme === context.theme,
  );
  const usedExceptions = new Set<AxeException>();
  const failures = reported.filter((finding) => {
    if (!finding.impact || !failingImpacts.has(finding.impact)) {
      return false;
    }
    const exception = applicableExceptions.find((candidate) =>
      matchesException(finding, candidate),
    );
    if (exception) {
      usedExceptions.add(exception);
      return false;
    }
    return true;
  });

  return {
    failures,
    reported,
    staleExceptions: applicableExceptions.filter((exception) => !usedExceptions.has(exception)),
  };
};

const validateAxeExceptions = (exceptions: AxeException[]): void => {
  if (!exceptions.every((exception) => isExactException(exception))) {
    throw new Error("Axe exceptions must be exact and fully documented");
  }
};

const isExactException = (exception: AxeException): boolean => {
  const required = [
    exception.date,
    exception.impact,
    exception.rationale,
    exception.reviewer,
    exception.route,
    exception.rule,
    exception.state,
    exception.target,
    exception.theme,
    exception.trackingIssue,
  ];

  return required.every((value) => value.trim() !== "" && !value.includes("*"));
};

const matchesException = (finding: AxeFinding, exception: AxeException): boolean =>
  finding.impact === exception.impact &&
  finding.route === exception.route &&
  finding.rule === exception.rule &&
  finding.state === exception.state &&
  finding.target === exception.target &&
  finding.theme === exception.theme;

export { formatAxeFailures } from "./violations.js";
export {
  analyzeAccessibility,
  assessAxeResults,
  axeExceptions,
  themeSensitiveRules,
  validateAxeExceptions,
};
