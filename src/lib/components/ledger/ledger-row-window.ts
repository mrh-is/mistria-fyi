interface RowWindow {
  end: number;
  start: number;
}

const OVERSCAN = 0.5;
const STEP = 12;
// An explicit reveal or restore has a screenful ready before the viewport observer runs.
const REVEAL_ROWS = 24;

const windowAround = (index: number, count: number): RowWindow => ({
  end: Math.min(count, index + REVEAL_ROWS),
  start: Math.max(0, index - STEP),
});

interface ShelfMeasure {
  readonly renderedBottom: number;
  readonly renderedTop: number;
  readonly rowHeight: number;
  readonly top: number;
  readonly viewportHeight: number;
}

/** Map the viewport onto the shelf, using measured space where rows are mounted. */
const viewportWindow = (
  count: number,
  current: Readonly<RowWindow>,
  { renderedBottom, renderedTop, rowHeight, top, viewportHeight }: ShelfMeasure,
): RowWindow | undefined => {
  const pad = viewportHeight * OVERSCAN;
  const bottom = renderedBottom + (count - current.end) * rowHeight;
  if (bottom <= -pad || top >= viewportHeight + pad) {
    return undefined;
  }

  const indexAt = (y: number): number => {
    if (y < renderedTop) {
      return (y - top) / rowHeight;
    }
    if (y > renderedBottom) {
      return current.end + (y - renderedBottom) / rowHeight;
    }
    const height = Math.max(rowHeight, renderedBottom - renderedTop);
    return current.start + ((y - renderedTop) / height) * (current.end - current.start);
  };
  return {
    end: Math.min(count, Math.ceil(indexAt(viewportHeight + pad) / STEP) * STEP),
    start: Math.max(0, Math.floor(indexAt(-pad) / STEP) * STEP),
  };
};

export { REVEAL_ROWS, viewportWindow, windowAround };
export type { RowWindow, ShelfMeasure };
