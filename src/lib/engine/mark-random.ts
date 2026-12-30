/** The low & high ends of a random draw. */
interface Range {
  readonly high: number;
  readonly low: number;
}

/** FNV-1a's published 32-bit constants. */
const FNV_OFFSET_BASIS = 2_166_136_261;

const FNV_PRIME = 16_777_619;

/** Mulberry32's published constants. */
const MULBERRY = { increment: 0x6d_2b_79_f5, mask: 61, shiftA: 15, shiftB: 7, shiftC: 14 } as const;

/** How many values a u32 can hold, which scales a hash to 0–1. */
const U32_RANGE = 4_294_967_296;

type Random = () => number;

/** A seeded generator (FNV-1a into mulberry32). */
const randomFrom = (key: string): Random => {
  let state = FNV_OFFSET_BASIS;
  for (const char of key) {
    state = Math.imul(state ^ (char.codePointAt(0) ?? 0), FNV_PRIME);
  }
  return () => {
    // Wraps to 32 bits, which `Math.trunc` wouldn't.
    state = Math.imul(state + MULBERRY.increment, 1);
    let mixed = Math.imul(state ^ (state >>> MULBERRY.shiftA), 1 | state);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> MULBERRY.shiftB), MULBERRY.mask | mixed);
    return ((mixed ^ (mixed >>> MULBERRY.shiftC)) >>> 0) / U32_RANGE;
  };
};

const between = (random: Random, { high, low }: Range): number => low + random() * (high - low);

const fixed = (value: number, digits = 1): string => value.toFixed(digits);

export { between, fixed, randomFrom };
export type { Random, Range };
