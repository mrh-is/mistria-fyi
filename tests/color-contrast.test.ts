import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { hasText } from "#lib/utils/has-text.ts";

const css = readFileSync(new URL("../src/app.css", import.meta.url), "utf8");

type Rgb = [number, number, number];

const contrast = (first: Rgb, second: Rgb): number => {
  const [dark, light] = [luminance(first), luminance(second)].toSorted(
    (left, right) => left - right,
  );
  return (light + 0.05) / (dark + 0.05);
};

const hexToRgb = (hex: string): Rgb => {
  const digits = hex.replace("#", "");
  return [
    Number.parseInt(digits.slice(0, 2), 16) / 255,
    Number.parseInt(digits.slice(2, 4), 16) / 255,
    Number.parseInt(digits.slice(4, 6), 16) / 255,
  ];
};

const luminance = (rgb: Rgb): number => {
  const linear = rgb.map((channel) =>
    channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
  ) as Rgb;
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
};

const parseBlock = (selector: string): Record<string, string> => {
  const block = new RegExp(`${selector}\\s*\\{([\\s\\S]*?)\\n\\}`, "u").exec(css)?.[1];
  if (!hasText(block)) {
    throw new Error(`Theme not found: ${selector}`);
  }

  const tokens: Record<string, string> = {};
  for (const [, name, value] of block.matchAll(
    /--(?<name>[\w-]+):\s*(?<value>#[0-9a-fA-F]{6}|var\(--[\w-]+\))/gu,
  )) {
    tokens[name] = value;
  }
  return tokens;
};

/** `color-mix(in srgb, top percent%, bottom)`, as the components composite their tints. */
const mix = (top: Rgb, percent: number, bottom: Rgb): Rgb => {
  const share = percent / 100;
  return [0, 1, 2].map((index) => top[index] * share + bottom[index] * (1 - share)) as Rgb;
};

const requireColorToken = (value: string | undefined, message: string): string => {
  if (value === undefined || value === "") {
    throw new Error(message);
  }
  return value;
};

const resolveColor = (tokens: Record<string, string>, name: string): Rgb => {
  let value = requireColorToken(tokens[name], `Token not found: ${name}`);

  const seen = new Set<string>();
  while (value.startsWith("var(--")) {
    const ref = value.slice(6, -1);
    if (seen.has(ref)) {
      throw new Error(`Circular reference: ${name}`);
    }
    seen.add(ref);
    value = requireColorToken(tokens[ref], `Unresolved reference: ${ref} (from ${name})`);
  }

  return hexToRgb(value);
};

describe("theme contrast tokens", () => {
  const lightTokens = parseBlock(":root");
  const darkOverrides = parseBlock(String.raw`\.dark`);
  const darkTokens = { ...lightTokens, ...darkOverrides };

  it.each([
    ["light", lightTokens],
    ["dark", darkOverrides],
  ] as const)("%s theme's pencil marks read on paper", (_label, tokens) => {
    for (let level = 1; level <= 10; level++) {
      const ink = resolveColor(tokens, `color-heart-level-${level}`);

      expect(
        contrast(ink, resolveColor(tokens, "color-paper")),
        `level ${level}`,
      ).toBeGreaterThanOrEqual(3);
    }
  });

  it.each([
    ["light", lightTokens],
    ["dark", darkTokens],
  ] as const)("%s theme meets intended text and non-text combinations", (_label, tokens) => {
    const color = (token: string) => resolveColor(tokens, token);
    const textSurfaces = ["background", "card", "muted", "accent"];

    expect(contrast(color("primary-foreground"), color("primary"))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(color("destructive"), color("background"))).toBeGreaterThanOrEqual(4.5);

    for (const surface of textSurfaces) {
      expect(contrast(color("foreground"), color(surface))).toBeGreaterThanOrEqual(4.5);
      expect(contrast(color("muted-foreground"), color(surface))).toBeGreaterThanOrEqual(4.5);
    }

    expect(contrast(color("ring"), color("background"))).toBeGreaterThanOrEqual(3);
    expect(contrast(color("border"), color("background"))).toBeGreaterThanOrEqual(3);
    expect(contrast(color("input"), color("background"))).toBeGreaterThanOrEqual(3);
  });

  const categories = [
    "villagers",
    "quests",
    "renown",
    "museum",
    "skills",
    "cosmetics",
    "almanac",
    "animals",
    "recipes",
    "mines",
  ];

  it.each([
    ["light", lightTokens],
    ["dark", darkTokens],
  ] as const)("%s theme's category tabs & words read", (_label, tokens) => {
    const color = (token: string) => resolveColor(tokens, token);
    for (const key of categories) {
      // An active filter chip: ink on a 14% tint of the category over raised paper.
      const chip = mix(color(`color-category-${key}`), 14, color("color-paper-raised"));

      // Every tab & ribbon in a theme takes the same letter ink.
      expect(
        contrast(color("color-ribbon-foreground"), color(`color-category-${key}`)),
        `${key} tab`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrast(color(`color-category-${key}-text`), color("color-paper")),
        `${key} text`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(contrast(color("color-ink"), chip), `${key} chip`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each([
    ["light", lightTokens],
    ["dark", darkTokens],
  ] as const)("%s theme's tinted & filled pairs read", (_label, tokens) => {
    const color = (token: string) => resolveColor(tokens, token);

    const hovered = mix(color("destructive"), 90, color("background"));

    // A filled destructive action, at rest & at its 90% hover over the dialog.
    expect(contrast(color("destructive-foreground"), color("destructive"))).toBeGreaterThanOrEqual(
      4.5,
    );
    expect(contrast(color("destructive-foreground"), hovered)).toBeGreaterThanOrEqual(4.5);

    // The 10px villager index letter on its 12% red wash.
    const wash = mix(color("color-category-villagers"), 12, color("color-paper"));

    expect(contrast(color("color-category-villagers-text"), wash)).toBeGreaterThanOrEqual(4.5);
  });
});
