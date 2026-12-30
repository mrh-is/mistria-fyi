/**
 * True only in a Workers Builds build of the production branch. `vite.config.ts` defines it from
 * the build environment, so no request can change it.
 */
declare const PRODUCTION_DEPLOYMENT: boolean;

export const isProductionDeployment = PRODUCTION_DEPLOYMENT;
