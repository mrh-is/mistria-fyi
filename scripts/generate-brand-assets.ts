import "#scripts/lib/require-pinned-node";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { chromium } from "@playwright/test";
import type { Page } from "@playwright/test";
import sharp from "sharp";

import type { Stateful } from "#lib/utils/mutable.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const STATIC = join(ROOT, "static");

const COLORS = {
  hairline: "#948a7c",
  ink: "#2e2a22",
  muted: "#6a6460",
  ochre: "#8a642e",
  paper: "#f7f5f0",
  raised: "#fdfcf9",
} as const;

const ribbonPaths = {
  category: "M 20 24 H 112 V 104 H 20 L 34 64 Z",
  favicon: "M 16 24 H 112 L 92 64 L 112 104 H 16 Z",
} as const;

/** The drawing's own sizes: the ribbon in a 128-unit box, laid out on a 512-unit icon. */
const RIBBON_BOX = 128;
const ICON_GRID = 512;
const NOTEBOOK_BOX = 24;
/** Placement on the {@link ICON_GRID}. A maskable icon keeps clear of the edge a launcher crops. */
const MASKABLE_INSET = 44;
const RIBBON_SCALE = 4.5;
const RIBBON_LEFT = -40;
const RIBBON_TOP = -38;
/** The notebook's size & nudge to the right, as a share of the icon. */
const NOTEBOOK_SHARE = 0.36;
const MASKABLE_NOTEBOOK_SHARE = 0.25;
const NOTEBOOK_NUDGE = 0.035;

const APPLE_ICON_SIZE = 180;
const SMALL_ICON_SIZE = 192;
const LARGE_ICON_SIZE = 512;

const SERVER_READY_ATTEMPTS = 50;
const SERVER_READY_DELAY_MS = 100;

const createIcon = async (size: number, maskable = false): Promise<Buffer> => {
  const inset = maskable ? size * (MASKABLE_INSET / ICON_GRID) : 0;
  const scale = maskable ? (size - inset * 2) / RIBBON_BOX : (size * RIBBON_SCALE) / ICON_GRID;
  const translateX = maskable ? inset : size * (RIBBON_LEFT / ICON_GRID);
  const translateY = maskable ? inset : size * (RIBBON_TOP / ICON_GRID);
  const category = `<path d="${ribbonPaths.category}" transform="translate(${translateX} ${translateY}) scale(${scale})" fill="${COLORS.ochre}"/>`;
  const notebookSize = size * (maskable ? MASKABLE_NOTEBOOK_SHARE : NOTEBOOK_SHARE);
  return sharp(
    svg(
      `<rect width="100%" height="100%" fill="${COLORS.paper}"/>${category}${notebookIcon((size - notebookSize) / 2 + size * NOTEBOOK_NUDGE, (size - notebookSize) / 2, notebookSize)}`,
      size,
      size,
    ),
  )
    .png()
    .toBuffer();
};

const waitForServer = async (url: string): Promise<void> => {
  for (let attempt = 0; attempt < SERVER_READY_ATTEMPTS; attempt += 1) {
    try {
      // oxlint-disable-next-line eslint/no-await-in-loop -- readiness polling must retry sequentially until the dev server answers
      await fetch(url);
      break;
    } catch {
      // oxlint-disable-next-line eslint/no-await-in-loop -- delay between sequential readiness retries
      await sleep(SERVER_READY_DELAY_MS);
    }
  }
};

const screenshotOgImage = async (page: Stateful<Page>, url: string): Promise<void> => {
  await page.goto(url, { waitUntil: "networkidle" });
  await page.screenshot({ path: join(STATIC, "og-image.png") });
};

const createOgImage = async (): Promise<void> => {
  const port = "48171";
  const url = `http://127.0.0.1:${port}/dev/og-image`;
  const server = spawn("pnpm", ["exec", "vite", "dev", "--host", "127.0.0.1", "--port", port], {
    cwd: ROOT,
    stdio: "ignore",
  });
  try {
    await waitForServer(url);
    const browser = await chromium.launch();
    await screenshotOgImage(await browser.newPage({ viewport: { height: 630, width: 1200 } }), url);
    await browser.close();
  } finally {
    server.kill();
  }
};

const main = async (): Promise<void> => {
  const favicon = sharp(
    svg(`<path d="${ribbonPaths.favicon}" fill="${COLORS.ochre}"/>`, RIBBON_BOX, RIBBON_BOX),
  );
  await Promise.all([
    favicon.png().toFile(join(STATIC, "favicon.png")),
    createIcon(APPLE_ICON_SIZE).then((image) =>
      sharp(image).toFile(join(STATIC, "apple-touch-icon.png")),
    ),
    createIcon(SMALL_ICON_SIZE).then((image) => sharp(image).toFile(join(STATIC, "icon-192.png"))),
    createIcon(SMALL_ICON_SIZE, true).then((image) =>
      sharp(image).toFile(join(STATIC, "icon-maskable-192.png")),
    ),
    createIcon(LARGE_ICON_SIZE).then((image) => sharp(image).toFile(join(STATIC, "icon-512.png"))),
    createIcon(LARGE_ICON_SIZE, true).then((image) =>
      sharp(image).toFile(join(STATIC, "icon-maskable-512.png")),
    ),
  ]);
  await createOgImage();
  console.log("Generated brand assets.");
};

const notebookIcon = (x: number, y: number, size: number): string =>
  `<g transform="translate(${x} ${y}) scale(${size / NOTEBOOK_BOX})" fill="none" stroke="${COLORS.paper}" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"><path d="M6 4h11a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-11a1 1 0 0 1 -1 -1v-14a1 1 0 0 1 1 -1m3 0v18"/><path d="M13 8l2 0"/><path d="M13 12l2 0"/></g>`;

const svg = (content: string, width: number, height: number): Buffer =>
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${content}</svg>`,
  );

await main();
