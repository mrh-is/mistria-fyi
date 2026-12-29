import { AxeBuilder } from "@axe-core/playwright";
import type { Page, TestInfo } from "@playwright/test";
import type { AxeResults } from "axe-core";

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

const analyzeAccessibility = async (
  page: Page,
  context: AxeRunContext,
  { testInfo, rules }: AxeRunOptions = {},
): Promise<AxeAssessment> => {
  await waitForRendering(page);
  let builder = new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]);
  if (rules) {
    builder = builder.withRules(rules);
  }
  const results = await builder.analyze();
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
