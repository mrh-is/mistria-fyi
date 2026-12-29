/** How a tracker row presents itself; `TrackerRow` renders each mode differently. */
export type TrackerRowDisplay =
  | { dimmed?: boolean; mode: "incomplete" }
  | { leaving?: boolean; mode: "completed" }
  | { mode: "obtained" }
  | { mode: "spoilered" };

/**
 * Picks a row's display mode. A spoilered name wins over completion, so a spoilered row stays
 * spoilered even when its progress was imported. Defaults describe a plain, incomplete row.
 */
export const trackerRowDisplay = ({
  completed,
  dimmed = false,
  leaving = false,
  spoilered = false,
}: {
  completed: boolean;
  dimmed?: boolean;
  leaving?: boolean;
  spoilered?: boolean;
}): TrackerRowDisplay => {
  if (spoilered) {
    return { mode: "spoilered" };
  }
  if (completed) {
    return { leaving, mode: "completed" };
  }
  return { dimmed, mode: "incomplete" };
};
