/** A run of literal text, or the position a named placeholder landed in. */
type MessagePart<Slot extends string = string> = { readonly slot: Slot } | string;

const SLOT_OPEN = "";
const SLOT_CLOSE = "";
const SLOT_PATTERN = /(?<slot>[^]*)/u;

/**
 * Renders a localized message whose placeholders hold markup (a link, an icon) rather than text.
 * `render` receives a `slot` function that swaps a name for a private-use marker, so it passes the
 * markers into the message (for example, by passing `slot("studio")` as an input). The rendered string
 * is split back apart at the markers, and each locale's word order decides where the slots land.
 * A message that drops a placeholder throws, since a silently missing link is a translation bug.
 */
const messageParts = <Slot extends string>(
  render: (slot: (name: Slot) => string) => string,
): MessagePart<Slot>[] => {
  const requested = new Set<Slot>();
  const text = render((name) => {
    requested.add(name);
    return `${SLOT_OPEN}${name}${SLOT_CLOSE}`;
  });

  const pieces = text.split(SLOT_PATTERN);
  const used = new Set(pieces.filter((_piece, index) => index % 2 === 1));
  const dropped = [...requested].filter((name) => !used.has(name));
  if (dropped.length > 0) {
    throw new Error(
      `Message dropped placeholder(s) ${dropped.join(", ")}: ${JSON.stringify(text)}`,
    );
  }
  return pieces.flatMap((piece, index): MessagePart<Slot>[] => {
    if (index % 2 === 1) {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only `slot` writes the markers, so the text between them is a requested name
      return [{ slot: piece as Slot }];
    }
    return piece === "" ? [] : [piece];
  });
};

export { messageParts };
export type { MessagePart };
