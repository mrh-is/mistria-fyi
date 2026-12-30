import { describe, expect, it, vi } from "vitest";

import { meterInput } from "#lib/attachments/meter-input.js";

interface MeterSetup {
  discreteMarks?: boolean;
  max: number;
  rect: DOMRect;
}

/** A meter that keeps what it commits, with a pointer to press & drag along it. */
const setUpMeter = ({ discreteMarks, max, rect }: MeterSetup) => {
  const element = document.createElement("div");
  vi.spyOn(element, "getBoundingClientRect").mockReturnValue(rect);
  Object.defineProperty(element, "setPointerCapture", { value: vi.fn<() => void>() });
  let level = 0;
  const onCommit = vi.fn<(value: number) => void>((value) => {
    level = value;
  });
  const onPreview = vi.fn<(value: number | undefined) => void>();
  const getValue = () => level;
  meterInput({ discreteMarks, getValue, max, min: 0, onCommit, onPreview })(element);
  const pointer = (type: string, clientX: number): void => {
    element.dispatchEvent(new PointerEvent(type, { clientX, isPrimary: true, pointerId: 1 }));
  };
  return { element, onCommit, onPreview, pointer };
};

/** Presses at the first position, passes through the rest, & releases at the last one. */
const drag = (pointer: (type: string, clientX: number) => void, positions: number[]): void => {
  pointer("pointerdown", positions[0]);
  for (const position of positions.slice(1)) {
    pointer("pointermove", position);
  }
  pointer("pointerup", positions.at(-1) ?? positions[0]);
};

describe("meter input", () => {
  const ruler: MeterSetup = { max: 60, rect: new DOMRect(10, 20, 120, 40) };

  it("previews a drag & ignores keys until it ends", () => {
    const { element, onCommit, onPreview, pointer } = setUpMeter(ruler);
    pointer("pointerdown", 30);
    pointer("pointermove", 70);
    element.dispatchEvent(new KeyboardEvent("keydown", { key: "End" }));

    expect(onPreview.mock.calls).toStrictEqual([[10], [30]]);
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("commits a drag once on release", () => {
    const { onCommit, onPreview, pointer } = setUpMeter(ruler);
    pointer("pointerdown", 30);
    pointer("pointerup", 130);
    pointer("lostpointercapture", 130);

    expect(onPreview).toHaveBeenLastCalledWith(undefined);
    expect(onCommit).toHaveBeenCalledExactlyOnceWith(60);
  });

  it("discards a canceled drag", () => {
    const { onCommit, onPreview, pointer } = setUpMeter(ruler);
    pointer("pointerdown", 110);
    pointer("pointercancel", 110);

    expect(onPreview).toHaveBeenLastCalledWith(undefined);
    expect(onCommit).not.toHaveBeenCalled();
  });
});

describe("meter input with discrete marks", () => {
  const marks: MeterSetup = { discreteMarks: true, max: 10, rect: new DOMRect(10, 20, 240, 44) };

  it("maps the whole width of each mark and steps down when reselected", () => {
    const { onCommit, pointer } = setUpMeter(marks);
    drag(pointer, [11]);
    drag(pointer, [249]);
    drag(pointer, [228]);

    expect(onCommit.mock.calls).toStrictEqual([[1], [10], [9]]);
  });

  it.each([
    { path: [215, 239, 215], start: 215, when: "a drag leaves the mark & returns" },
    { path: [239, 215], start: 215, when: "a drag from the next mark ends on it" },
    { path: [239, 300, 239], start: 239, when: "a drag leaves the track & returns" },
  ])("keeps the level when $when", ({ path, start }) => {
    const { onCommit, pointer } = setUpMeter(marks);
    drag(pointer, [start]);
    onCommit.mockClear();
    drag(pointer, path);

    expect(onCommit).not.toHaveBeenCalled();
  });
});
