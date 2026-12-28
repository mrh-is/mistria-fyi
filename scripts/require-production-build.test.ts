import { describe, expect, it } from "vitest";

import { productionBuildProblem } from "./require-production-build.js";

describe("productionBuildProblem", () => {
  it("allows a Workers Builds build of `main`", () => {
    expect(productionBuildProblem({ WORKERS_CI_BRANCH: "main" })).toBeUndefined();
  });

  it.each([{}, { WORKERS_CI_BRANCH: "" }, { WORKERS_CI_BRANCH: "next" }])(
    "refuses a build of anything else: %o",
    (env) => {
      expect(productionBuildProblem(env)).toContain("WORKERS_CI_BRANCH");
    },
  );

  it("refuses a Preview build of `main`", () => {
    expect(
      productionBuildProblem({ CLOUDFLARE_PREVIEW_BUILD: "true", WORKERS_CI_BRANCH: "main" }),
    ).toContain("CLOUDFLARE_PREVIEW_BUILD");
  });
});
