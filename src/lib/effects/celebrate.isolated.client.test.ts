import type confettiModule from "canvas-confetti";
import { afterEach, describe, expect, it, vi } from "vitest";

import { celebrate, celebrateCategory } from "#lib/effects/celebrate.js";

const confetti = vi.hoisted(() => vi.fn<typeof confettiModule>());

vi.mock(import("canvas-confetti"), () => ({
  default: confetti as unknown as typeof confettiModule,
}));

describe("confetti colors", () => {
  afterEach(() => {
    confetti.mockClear();
    document.documentElement.removeAttribute("style");
  });

  it("reads the burst palette from the --color-confetti-* tokens", () => {
    for (let count = 1; count <= 7; count += 1) {
      document.documentElement.style.setProperty(
        `--color-confetti-${count.toString()}`,
        `#00000${count.toString()}`,
      );
    }

    celebrate();
    celebrateCategory();

    const [burst, ...category] = confetti.mock.calls.map(
      ([options]) => options as { colors: string[] },
    );

    expect(burst.colors).toStrictEqual(["#000001", "#000002", "#000003", "#000004", "#000005"]);
    expect(category[0].colors).toStrictEqual([
      "#000001",
      "#000002",
      "#000003",
      "#000004",
      "#000006",
      "#000007",
    ]);
  });
});
