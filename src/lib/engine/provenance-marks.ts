/**
 * The mark a checked box draws. Its shape is the status: a slash for obtained, an X for completed.
 * Provenance only picks the tool that drew it, and the fact's key seeds the tool's variation, so a
 * row's mark never changes but no two rows match. Pure: `tracker-checkbox.svelte` renders it.
 *
 * Every mark is drawn in the checkbox's 28-unit viewBox. The order of the random draws fixes each
 * mark, so keep it stable. See `https://github.com/mrh-is/mistria-fyi/blob/fe6cf301719fb3e85cbcc43312c6a08a101538ac/docs/decisions/2026-10-30-provenance-marks.md`.
 */
import type { ProvenanceSource } from "./provenance.js";

type MarkElement =
  | { animated?: boolean; kind: "stroke"; opacity?: number; path: string; width: string }
  | { cx: string; cy: string; kind: "dot"; radius: string }
  | { kind: "bar"; transform: string };

/** Uneven stamp pressure: a white-to-grey ramp, as a mask, across the 28-unit box. */
interface MarkPressure {
  end: number;
  x1: string;
  x2: string;
  y1: string;
  y2: string;
}

interface MarkLayer {
  elements: readonly MarkElement[];
  filter: string;
  opacity?: number;
  pressure?: MarkPressure;
  roundCaps?: boolean;
  transform?: string;
}

/** Each tool's filter variations, so the app defines a few filters rather than one per mark. */
const MARK_FILTER_SEEDS: readonly number[] = Array.from(
  { length: 8 },
  (_value, index) => index + 1,
);

const BOX_CENTER = 14;
/** The colored pencil's strength relative to the pen. */
const PENCIL_WEIGHT = 0.75;
/** The stamp's bars cross at right angles. */
const BAR_DEGREES = 45;
/** How far from the center a pressure fade starts & ends. */
const PRESSURE_REACH = 8;
const WHITE = 255;

/**
 * How much each mark varies, as the range of a random draw, in viewBox units unless the name
 * says degrees. They're tuned by eye.
 */
interface Range {
  high: number;
  low: number;
}
const MISREGISTER = {
  degrees: { high: 3, low: -3 },
  x: { high: 0.9, low: -0.9 },
  y: { high: 0.7, low: -0.7 },
} as const satisfies Record<string, Range>;
/** Below 0 is no fade. */
const PRESSURE_FADE: Range = { high: 0.45, low: -0.1 };
const PEN = {
  blotRadius: { high: 1.7, low: 1.1 },
  bow: { high: 1.8, low: -1.8 },
  end: { high: 1.8, low: -1.8 },
  /** Where along the stroke each curve control sits, from 0 to 1. */
  firstControl: { high: 0.4, low: 0.25 },
  /** The second control's bow, as a share of the first's. */
  secondBow: { high: 1.3, low: 0.3 },
  secondControl: { high: 0.75, low: 0.6 },
  start: { high: 1.6, low: -1.6 },
  width: { high: 2.8, low: 2.1 },
} as const satisfies Record<string, Range>;
const STAMP_DEGREES: Range = { high: 5, low: -5 };
const TYPEWRITER = {
  degrees: { high: 2.5, low: -2.5 },
  x: { high: 0.4, low: -0.4 },
  y: { high: 0.5, low: -0.3 },
} as const satisfies Record<string, Range>;

interface Point {
  x: number;
  y: number;
}
/** The pen's strokes before they vary: the slash, then the crossing one. */
const PEN_SLASH = { end: { x: 6.6, y: 21.7 }, start: { x: 21.9, y: 3.1 } } as const;
const PEN_CROSS = { end: { x: 25.6, y: 24.1 }, start: { x: 7.4, y: 7.6 } } as const;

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

const pickFilter = (random: Random, tool: "pen" | "pencil" | "ribbon" | "stamp"): string => {
  const seed = MARK_FILTER_SEEDS[Math.floor(random() * MARK_FILTER_SEEDS.length)];
  return `url(#mark-${tool}-${String(seed)})`;
};

/** Where a later stroke lands, a little out of register with the first. */
const misregister = (random: Random): string => {
  const x = fixed(between(random, MISREGISTER.x), 2);
  const y = fixed(between(random, MISREGISTER.y), 2);
  const angle = fixed(between(random, MISREGISTER.degrees));
  return `translate(${x} ${y}) rotate(${angle} ${String(BOX_CENTER)} ${String(BOX_CENTER)})`;
};

/** A fade in a random direction, by 0 to about 45%. About a fifth don't fade at all. */
const pressure = (random: Random): MarkPressure => {
  const angle = between(random, { high: 2 * Math.PI, low: 0 });
  const fade = Math.max(0, between(random, PRESSURE_FADE));
  const dx = Math.cos(angle) * PRESSURE_REACH;
  const dy = Math.sin(angle) * PRESSURE_REACH;
  return {
    end: Math.round(WHITE * (1 - fade)),
    x1: fixed(BOX_CENTER - dx, 2),
    x2: fixed(BOX_CENTER + dx, 2),
    y1: fixed(BOX_CENTER - dy, 2),
    y2: fixed(BOX_CENTER + dy, 2),
  };
};

/** The moments of one tool's mark, each a layer or two. */
interface ToolMark {
  /** The crossing stroke alone, landing later. */
  cross: () => MarkLayer[];
  /** Obtained, then done: the slash, then the crossing stroke a little out of register. */
  quest: () => MarkLayer[];
  slash: () => MarkLayer[];
  /** One moment: both strokes at once. */
  x: () => MarkLayer[];
}

interface PenStrokeEnds {
  end: Point;
  start: Point;
}

const penControlPoints = (
  { start: { x: x0, y: y0 }, end: { x: x1, y: y1 } }: PenStrokeEnds,
  random: Random,
) => {
  const length = Math.hypot(x1 - x0, y1 - y0);
  const normalX = -(y1 - y0) / length;
  const normalY = (x1 - x0) / length;
  const bow = between(random, PEN.bow);
  const bow2 = bow * between(random, PEN.secondBow);
  const at = (position: number, offset: number): string =>
    `${fixed(x0 + (x1 - x0) * position + normalX * offset)} ${fixed(y0 + (y1 - y0) * position + normalY * offset)}`;

  return {
    control1: at(between(random, PEN.firstControl), bow),
    control2: at(between(random, PEN.secondControl), bow2),
  };
};

const penStroke = (
  { end, start }: PenStrokeEnds,
  animated: boolean,
  random: Random,
): MarkElement[] => {
  const x0 = start.x + between(random, PEN.start);
  const y0 = start.y + between(random, PEN.start);
  const x1 = end.x + between(random, PEN.end);
  const y1 = end.y + between(random, PEN.end);

  const { control1, control2 } = penControlPoints(
    { end: { x: x1, y: y1 }, start: { x: x0, y: y0 } },
    random,
  );
  const radius = between(random, PEN.blotRadius);
  const width = between(random, PEN.width);
  return [
    {
      ...(animated ? { animated } : {}),
      kind: "stroke",
      path: `M${fixed(x0)} ${fixed(y0)} C${control1} ${control2} ${fixed(x1)} ${fixed(y1)}`,
      width: fixed(width, 2),
    },
    { cx: fixed(x0, 2), cy: fixed(y0, 2), kind: "dot", radius: fixed(radius, 2) },
  ];
};

/** Today's X, loosened: each stroke's ends, bow, & weight vary, and a nib blot starts it. */
const pen = (random: Random): ToolMark => {
  const filter = pickFilter(random, "pen");
  const later = misregister(random);
  const first = penStroke(PEN_SLASH, false, random);
  const second = penStroke(PEN_CROSS, true, random);
  const slash: MarkLayer = { elements: first, filter, roundCaps: true };
  const cross: MarkLayer = { elements: second, filter, roundCaps: true };
  const crossLater: MarkLayer = { ...cross, transform: later };
  return {
    cross: () => [crossLater],
    quest: () => [slash, crossLater],
    slash: () => [slash],
    x: () => [slash, cross],
  };
};

/** Square-ended bars, set a few degrees off, with specks the ink missed & a pressure fade. */
const stamp = (random: Random): ToolMark => {
  const filter = pickFilter(random, "stamp");
  const first = `rotate(${fixed(between(random, STAMP_DEGREES))} ${String(BOX_CENTER)} ${String(BOX_CENTER)})`;
  const firstPressure = pressure(random);
  const later = misregister(random);
  const laterPressure = pressure(random);
  const bar = (angle: number): MarkElement => ({
    kind: "bar",
    transform: `rotate(${String(angle)} ${String(BOX_CENTER)} ${String(BOX_CENTER)})`,
  });
  const slash: MarkLayer = {
    elements: [bar(-BAR_DEGREES)],
    filter,
    pressure: firstPressure,
    transform: first,
  };
  const cross: MarkLayer = {
    elements: [bar(BAR_DEGREES)],
    filter,
    pressure: laterPressure,
    transform: `${first} ${later}`,
  };
  return {
    cross: () => [cross],
    quest: () => [slash, cross],
    slash: () => [slash],
    x: () => [{ ...slash, elements: [bar(-BAR_DEGREES), bar(BAR_DEGREES)] }],
  };
};

/** Two light, grainy passes per stroke, inside the box. */
const pencil = (random: Random): ToolMark => {
  const filter = pickFilter(random, "pencil");
  const later = misregister(random);
  const stroke = (path: string, secondPath: string): MarkLayer => ({
    elements: [
      { kind: "stroke", path, width: "1.6" },
      { kind: "stroke", opacity: 0.6, path: secondPath, width: "0.9" },
    ],
    filter,
    opacity: PENCIL_WEIGHT,
    roundCaps: true,
  });
  const slash = stroke(
    "M9.3 19.9 C12.1 16.5 15.2 12.5 18.9 8.2",
    "M9.9 20.2 C12.6 16.9 15.6 13 19.1 8.9",
  );
  const cross = stroke(
    "M9.1 8.5 C12.3 12 15.7 16 19.2 19.8",
    "M9.6 8.2 C12.8 11.6 16.1 15.4 19.5 19.1",
  );
  const crossLater: MarkLayer = { ...cross, transform: later };
  return {
    cross: () => [crossLater],
    quest: () => [slash, crossLater],
    slash: () => [slash],
    x: () => [slash, cross],
  };
};

const TYPED_SLASH: readonly MarkElement[] = [
  { kind: "stroke", path: "M17.5 10.4 L10.7 18.4", width: "1.75" },
  { kind: "stroke", path: "M15.9 10.4 H19 M9.2 18.4 H12.3", width: "1.25" },
];
const TYPED_BACKSLASH: readonly MarkElement[] = [
  { kind: "stroke", path: "M10.7 10.4 L17.5 18.4", width: "1.75" },
  { kind: "stroke", path: "M9.2 10.4 H12.3 M15.9 18.4 H19", width: "1.25" },
];

/** A small serifed x, struck a hair off level. A quest types `/`, then `\` a little further on. */
const typewriter = (random: Random): ToolMark => {
  const filter = pickFilter(random, "ribbon");
  const x = fixed(between(random, TYPEWRITER.x), 2);
  const y = fixed(between(random, TYPEWRITER.y), 2);
  const angle = fixed(between(random, TYPEWRITER.degrees));
  const first = `translate(${x} ${y}) rotate(${angle} ${String(BOX_CENTER)} ${String(BOX_CENTER)})`;
  const later = misregister(random);
  const slash: MarkLayer = { elements: TYPED_SLASH, filter, transform: first };
  const cross: MarkLayer = { elements: TYPED_BACKSLASH, filter, transform: `${first} ${later}` };
  return {
    cross: () => [cross],
    quest: () => [slash, cross],
    slash: () => [slash],
    x: () => [{ ...slash, elements: [...TYPED_SLASH, ...TYPED_BACKSLASH] }],
  };
};

const TOOLS: Readonly<Record<ProvenanceSource, (random: Random) => ToolMark>> = {
  inferred: pencil,
  manual: pen,
  save: stamp,
  unknown: typewriter,
};

interface MarkInput {
  /** Seeds the mark: the fact's key, so a row always draws the same one. */
  fact: string;
  /** See `FactProvenance.obtainedSource`. */
  obtainedSource?: ProvenanceSource;
  source: ProvenanceSource;
  state: "checked" | "obtained";
  /** A quest: obtained, then finished, so its X takes two moments rather than one. */
  twoMoments: boolean;
}

/** The layers of a checked box's mark, in paint order. */
const provenanceMark = ({
  fact,
  obtainedSource,
  source,
  state,
  twoMoments,
}: MarkInput): MarkLayer[] => {
  const random = randomFrom(fact);
  if (obtainedSource !== undefined && obtainedSource !== source && state === "checked") {
    // Each moment keeps its own tool, and the slash is the one this quest drew when obtained.
    const obtained = TOOLS[obtainedSource](random);
    return [...obtained.slash(), ...TOOLS[source](random).cross()];
  }
  const tool = TOOLS[source](random);
  if (state === "obtained") {
    return tool.slash();
  }
  return twoMoments ? tool.quest() : tool.x();
};

export { MARK_FILTER_SEEDS, provenanceMark };
export type { MarkElement, MarkInput, MarkLayer, MarkPressure };
