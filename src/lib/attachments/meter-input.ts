import type { Attachment } from "svelte/attachments";

interface MeterInputOptions {
  /** Divide the track into equal targets, with a second press on the top mark removing it. */
  discreteMarks?: boolean;
  getValue: () => number;
  majorStep?: number;
  max: number;
  min: number;
  onCommit: (value: number) => void;
  onPreview?: (value: number | undefined) => void;
  orientation?: "horizontal" | "vertical";
  /** Reverse the pointer axis, for example for a mine shaft that increases downwards. */
  reverse?: boolean;
}

type PointerEventType =
  | "lostpointercapture"
  | "pointercancel"
  | "pointerdown"
  | "pointermove"
  | "pointerup";

type MeterRange = Readonly<
  Pick<MeterInputOptions, "discreteMarks" | "getValue" | "max" | "min" | "reverse">
>;

const isOnTrack = (fraction: number): boolean => fraction >= 0 && fraction <= 1;

const bound = ({ max, min }: MeterRange, value: number): number =>
  Math.min(max, Math.max(min, value));

const valueAt = (range: MeterRange, fraction: number): number => {
  if (!Number.isFinite(fraction)) {
    return range.getValue();
  }
  const position = (range.reverse === true ? 1 - fraction : fraction) * (range.max - range.min);
  return range.discreteMarks === true
    ? bound(range, range.min + Math.max(1, Math.floor(position) + 1))
    : bound(range, range.min + Math.round(position));
};

/** The value a key moves the meter to, or `undefined` for a key it leaves alone. */
const keyTarget = (
  key: string,
  { getValue, majorStep, max, min }: Readonly<MeterInputOptions>,
): number | undefined => {
  const current = getValue();
  const targets: Partial<Record<string, number>> = {
    ArrowDown: current - 1,
    ArrowLeft: current - 1,
    ArrowRight: current + 1,
    ArrowUp: current + 1,
    End: max,
    Home: min,
    PageDown: majorStep === undefined ? undefined : current - majorStep,
    PageUp: majorStep === undefined ? undefined : current + majorStep,
  };
  return targets[key];
};

/** One pointer gesture at a time: it previews as it moves and commits on release. */
class MeterGesture {
  readonly #element: HTMLElement;
  readonly #options: Readonly<MeterInputOptions>;
  #pointer: number | undefined;
  #pressedTopMark: number | undefined;

  constructor(element: HTMLElement, options: Readonly<MeterInputOptions>) {
    this.#element = element;
    this.#options = options;
  }

  get active(): boolean {
    return this.#pointer !== undefined;
  }

  cancel(event: PointerEvent): void {
    if (event.pointerId === this.#pointer) {
      this.#finish();
    }
  }

  move(event: PointerEvent): void {
    if (event.pointerId !== this.#pointer) {
      return;
    }
    const fraction = this.#fractionAt(event);
    const target = valueAt(this.#options, fraction);
    if (target !== this.#pressedTopMark || !isOnTrack(fraction)) {
      this.#pressedTopMark = undefined;
    }
    this.#options.onPreview?.(target);
  }

  press(event: PointerEvent): void {
    if (this.active || !event.isPrimary || event.button !== 0) {
      return;
    }
    this.#capture(event.pointerId);
    const { discreteMarks, getValue, onPreview } = this.#options;
    const fraction = this.#fractionAt(event);
    const target = valueAt(this.#options, fraction);
    if (discreteMarks === true && isOnTrack(fraction) && target === getValue()) {
      this.#pressedTopMark = target;
    }
    onPreview?.(target);
  }

  release(event: PointerEvent): void {
    if (event.pointerId !== this.#pointer) {
      return;
    }
    const current = this.#options.getValue();
    const fraction = this.#fractionAt(event);
    const target = valueAt(this.#options, fraction);
    const reselected = target === this.#pressedTopMark && target === current && isOnTrack(fraction);
    const value = reselected ? bound(this.#options, target - 1) : target;
    this.#finish();
    if (value !== current) {
      this.#options.onCommit(value);
    }
  }

  stop(): void {
    if (this.#pointer === undefined) {
      return;
    }
    if (this.#element.hasPointerCapture(this.#pointer)) {
      this.#element.releasePointerCapture(this.#pointer);
    }
    this.#finish();
  }

  #capture(pointer: number): void {
    this.#element.setPointerCapture(pointer);
    this.#pointer = pointer;
    this.#element.focus({ preventScroll: true });
  }

  #finish(): void {
    this.#pointer = undefined;
    this.#pressedTopMark = undefined;
    this.#options.onPreview?.(undefined);
  }

  #fractionAt({ clientX, clientY }: PointerEvent): number {
    const { bottom, height, left, width } = this.#element.getBoundingClientRect();
    return this.#options.orientation === "vertical"
      ? (bottom - clientY) / height
      : (clientX - left) / width;
  }
}

const listenForGesture = (
  element: HTMLElement,
  gesture: Readonly<Pick<MeterGesture, "cancel" | "move" | "press" | "release">>,
  signal: AbortSignal,
): void => {
  const on = (type: PointerEventType, handle: (event: PointerEvent) => void): void => {
    element.addEventListener(type, handle, { signal });
  };
  on("pointerdown", (event) => {
    gesture.press(event);
  });
  on("pointermove", (event) => {
    gesture.move(event);
  });
  on("pointerup", (event) => {
    gesture.release(event);
  });
  on("pointercancel", (event) => {
    gesture.cancel(event);
  });
  on("lostpointercapture", (event) => {
    gesture.cancel(event);
  });
};

const pressKey = (event: KeyboardEvent, options: Readonly<MeterInputOptions>): void => {
  const target = keyTarget(event.key, options);
  if (event.altKey || event.ctrlKey || event.metaKey || target === undefined) {
    return;
  }
  event.preventDefault();
  const next = bound(options, target);
  if (next !== options.getValue()) {
    options.onCommit(next);
  }
};

/** Attach to the focusable slider spanning the meter's value range. Set touch-action to pan
 * perpendicular to the meter so scrolling can cancel a gesture without committing. */
export const meterInput =
  (options: Readonly<MeterInputOptions>): Attachment<HTMLElement> =>
  (element) => {
    const gesture = new MeterGesture(element, options);
    const listeners = new AbortController();
    const { signal } = listeners;
    element.addEventListener(
      "keydown",
      (event) => {
        if (!gesture.active) {
          pressKey(event, options);
        }
      },
      { signal },
    );
    listenForGesture(element, gesture, signal);
    return () => {
      listeners.abort();
      gesture.stop();
    };
  };
