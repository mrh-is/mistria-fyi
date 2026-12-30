import confetti from "canvas-confetti";

import { CONFETTI_COLOR_COUNT, confettiColors } from "#lib/utils/palette.js";

/** The token numbers of the first `count` confetti colors. */
const firstColors = (count: number): number[] =>
  Array.from({ length: count }, (_value, index) => index + 1);

const SECTION_COLOR_COUNT = 5;
const SECTION_COLORS = firstColors(SECTION_COLOR_COUNT);
/** The bigger burst uses every color but this one. */
const CATEGORY_OMITTED_COLOR = 5;
const CATEGORY_COLORS = firstColors(CONFETTI_COLOR_COUNT).filter(
  (number) => number !== CATEGORY_OMITTED_COLOR,
);

/** Fire a confetti burst for milestone completions (sections, categories). */
const celebrate = (): void => {
  void confetti({
    colors: confettiColors(SECTION_COLORS),
    decay: 0.9,
    disableForReducedMotion: true,
    gravity: 1.2,
    origin: { x: 0.5, y: 0.7 },
    particleCount: 80,
    spread: 70,
    startVelocity: 30,
    ticks: 120,
  });
};

/** Fire a bigger confetti burst for category-level completions. */
const celebrateCategory = (): void => {
  const defaults = {
    colors: confettiColors(CATEGORY_COLORS),
    decay: 0.92,
    disableForReducedMotion: true,
    gravity: 1,
    ticks: 150,
  };

  void confetti({
    ...defaults,
    angle: 60,
    origin: { x: 0, y: 0.7 },
    particleCount: 60,
    spread: 55,
    startVelocity: 40,
  });
  void confetti({
    ...defaults,
    angle: 120,
    origin: { x: 1, y: 0.7 },
    particleCount: 60,
    spread: 55,
    startVelocity: 40,
  });
};

export { celebrate, celebrateCategory };
