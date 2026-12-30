interface ReadingPosition {
  readonly fact?: string;
  /** The row's key in its section, which mounts the row again before the restore. */
  readonly key?: string;
  readonly section: string;
  readonly top: number;
}

const SECTION = "[data-ledger-section][id], [data-source-section][id]";
/** Where to look for the row being read, as shares of the screen's height, best first. */
const READING_LINES = { center: 0.5, lower: 0.7, upper: 0.3 };

const ledgerContent = (): HTMLElement | null =>
  document.querySelector<HTMLElement>("[data-ledger-content]:not([inert] *)");

const positionAt = (content: HTMLElement, line: number): ReadingPosition | undefined => {
  const bounds = content.getBoundingClientRect();
  const hit = document.elementFromPoint(
    bounds.left + bounds.width / 2,
    globalThis.innerHeight * line,
  );
  const section = content.contains(hit) ? hit?.closest<HTMLElement>(SECTION) : undefined;
  if (!section) {
    return undefined;
  }
  const row = hit?.closest<HTMLElement>("[data-ledger-fact]");
  return {
    fact: row?.dataset.ledgerFact,
    key: row?.dataset.ledgerKey,
    section: section.id,
    top: (row ?? section).getBoundingClientRect().top,
  };
};

const readPosition = (): ReadingPosition | undefined => {
  const content = ledgerContent();
  if (!content) {
    return undefined;
  }
  // Look below any sticky heading that covers the line on smaller screens.
  let fallback: ReadingPosition | undefined;
  for (const line of [READING_LINES.center, READING_LINES.upper, READING_LINES.lower]) {
    const position = positionAt(content, line);
    if (position?.fact !== undefined) {
      return position;
    }
    fallback ??= position;
  }
  return fallback;
};

export { ledgerContent, readPosition };
export type { ReadingPosition };
