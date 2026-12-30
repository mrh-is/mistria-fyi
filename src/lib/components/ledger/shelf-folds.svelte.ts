import type { Shelf } from "#lib/engine/shelves.js";

type ShelfFlags = Partial<Record<Shelf, boolean>>;

/** Which of a section's folded shelves (Not now & Completed) are open. */
class ShelfFolds {
  /** The shelf that opens with its section, because nothing there is left to do. */
  readonly #openedShelf: () => Shelf | undefined;
  /** Every shelf a Find match revealed stays open, so a later match elsewhere doesn't close it. */
  readonly #revealed = $state<ShelfFlags>({});
  /**
   * Whether the reader last opened or closed each shelf with its summary. It overrides the shelf's
   * default until something reveals the shelf, and it outlives the fold, so a search that prints
   * the shelf as one line hands it back as the reader left it.
   */
  readonly #toggled = $state<ShelfFlags>({});

  constructor(openedShelf: () => Shelf | undefined) {
    this.#openedShelf = openedShelf;
  }

  /** Whether a fold is open: the reader's last toggle, or else what revealed or forced it. */
  isOpen(shelf: Shelf): boolean {
    return (
      this.#toggled[shelf] ?? (this.#revealed[shelf] === true || this.#openedShelf() === shelf)
    );
  }

  reveal(shelf: Shelf): void {
    this.#revealed[shelf] = true;
    this.#toggled[shelf] = undefined;
  }

  /** Opens the shelf for a link, unless the reader has folded or opened it. */
  revealUntouched(shelf: Shelf): void {
    if (this.#toggled[shelf] === undefined) {
      this.#revealed[shelf] = true;
    }
  }

  toggle(shelf: Shelf, open: boolean): void {
    this.#toggled[shelf] = open;
    if (!open) {
      this.#revealed[shelf] = false;
    }
  }
}

export { ShelfFolds };
