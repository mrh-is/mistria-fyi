/** How a tracker row presents itself; `TrackerRow` renders each mode differently. */
export type TrackerRowDisplay =
  | { readonly dimmed?: boolean; readonly mode: "incomplete" }
  | { readonly leaving?: boolean; readonly mode: "completed" }
  | { readonly mode: "obtained" }
  | { readonly mode: "spoilered" };

/**
 * Picks a row's display mode. A spoilered name wins over completion, so a spoilered row stays
 * spoilered even when its progress was imported. Defaults describe a plain, incomplete row.
 */
export const trackerRowDisplay = ({
  completed,
  dimmed = false,
  leaving = false,
  spoilered = false,
}: Readonly<{
  completed: boolean;
  dimmed?: boolean;
  leaving?: boolean;
  spoilered?: boolean;
}>): TrackerRowDisplay => {
  if (spoilered) {
    return { mode: "spoilered" };
  }
  if (completed) {
    return { leaving, mode: "completed" };
  }
  return { dimmed, mode: "incomplete" };
};
