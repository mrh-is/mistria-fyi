import { codePoints } from "#lib/utils/code-points.js";

/** The 24px box a mark is drawn in, & where the hatch centers on it. */
const CENTER = { x: 12, y: 13 };
const STROKES = 8;
/** How far the strokes spread across the mark, & how unevenly they’re spaced, in pixels. */
const SPREAD = 18;
const SPACING_JITTER = 1.6;
const STROKE_LENGTH = { min: 13, range: 4 };
/** The slant, in degrees. */
const SLANT = { min: -38, range: 22 };
const DEGREES_IN_HALF_TURN = 180;

/** The constants of a linear congruential generator, which repeats the same marks for a seed. */
const GENERATOR = { increment: 1_013_904_223, multiplier: 1_664_525, range: 4_294_967_296 };
/** The offset basis & prime of the 32-bit FNV-1a hash. */
const HASH = { basis: 2_166_136_261, prime: 16_777_619 };
/** Spaces out the seeds of one villager’s marks. */
const MARK_SEED = { offset: 13, step: 97 };

const createRandom = (seed: number): (() => number) => {
  let value = seed;
  return () => {
    value = (Math.imul(value, GENERATOR.multiplier) + GENERATOR.increment) >>> 0;
    return value / GENERATOR.range;
  };
};

/** Curved strokes that follow the prototype’s pencil hatch, with repeatable spacing & slant. */
const hatch = (seed: number): string => {
  const random = createRandom(seed);
  const wobble = (): number => random() - 1 / 2;
  const angle = ((SLANT.min + random() * SLANT.range) * Math.PI) / DEGREES_IN_HALF_TURN;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const stroke = (index: number): string => {
    const offset = (index / (STROKES - 1) - 1 / 2) * SPREAD + wobble() * SPACING_JITTER;
    const length = STROKE_LENGTH.min + random() * STROKE_LENGTH.range;
    const x = CENTER.x - offset * sin;
    const y = CENTER.y + offset * cos;
    const point = (dx: number, dy: number): string =>
      `${(x + dx).toFixed(1)} ${(y + dy).toFixed(1)}`;
    const start = point(-cos * length, -sin * length);
    return `M${start} Q${point(wobble(), wobble())} ${point(cos * length, sin * length)}`;
  };
  return Array.from({ length: STROKES }, (_value, index) => stroke(index)).join(" ");
};

/** The hatch for one of a villager’s heart marks, the same on every visit. */
export const markHatch = (villager: string, index: number): string => {
  const seed = codePoints(villager).reduce(
    (hash, point) => Math.imul(hash ^ point, HASH.prime),
    HASH.basis,
  );
  return hatch(Math.imul(seed + index, MARK_SEED.step) + MARK_SEED.offset);
};
