import { resolve } from "node:path";

const PIPELINE_ROOT = resolve(import.meta.dirname, "..");
const SPRITES_OUTPUT_ROOT = resolve(PIPELINE_ROOT, "output", "sprites");

export { PIPELINE_ROOT, SPRITES_OUTPUT_ROOT };
