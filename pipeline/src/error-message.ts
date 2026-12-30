/** A caught value's message. JavaScript can throw anything, so `catch` can't promise an `Error`. */
export const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);
