import { prepareGameAssets } from "./parse/asset-input.js";

export const setup = async (): Promise<void> => {
  const { assetsDir } = await prepareGameAssets(process.env.MISTRIA_ASSETS);
  process.env.MISTRIA_ASSETS = assetsDir;
};
