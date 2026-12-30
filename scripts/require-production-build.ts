// Stops `cloudflare:deploy` outside a Workers Builds build of `main`. `vite.config.ts` turns on
// production feedback only there, so a deploy from anywhere else would go live with feedback as a
// dry run: players would see it accepted, and no issue would be filed.
import "#scripts/lib/require-pinned-node";
import { pathToFileURL } from "node:url";

/** Why this environment can't build a production deploy, or `undefined` when it can. */
const productionBuildProblem = (env: Readonly<NodeJS.ProcessEnv>): string | undefined => {
  if (env.CLOUDFLARE_PREVIEW_BUILD === "true") {
    return "CLOUDFLARE_PREVIEW_BUILD is set";
  }
  if (env.WORKERS_CI_BRANCH !== "main") {
    return `WORKERS_CI_BRANCH is ${JSON.stringify(env.WORKERS_CI_BRANCH)}, not "main"`;
  }
  return undefined;
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const problem = productionBuildProblem(process.env);
  if (problem !== undefined) {
    console.error(
      `Refusing to deploy to production: ${problem}. Workers Builds deploys \`main\`; see docs/deployment.md.`,
    );
    process.exitCode = 1;
  }
}

export { productionBuildProblem };
