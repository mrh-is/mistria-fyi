import type confettiModule from "canvas-confetti";
import { describe, expect, it, vi } from "vitest";

import { celebrate, celebrateCategory } from "#lib/effects/celebrate.js";

const confetti = vi.hoisted(() => vi.fn<typeof confettiModule>());

vi.mock(import("canvas-confetti"), () => ({
  default: confetti as unknown as typeof confettiModule,
}));

describe("celebrations", () => {
  it("delegates reduced-motion handling to canvas-confetti", () => {
    celebrate();
    celebrateCategory();

    expect(confetti.mock.calls.length).toBeGreaterThan(0);

    for (const call of confetti.mock.calls) {
      expect(call[0]).toMatchObject({ disableForReducedMotion: true });
    }
  });
});
