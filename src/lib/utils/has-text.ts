/** Whether a string is there & isn't empty. Use it where an empty string means the same as none. */
export const hasText = <T extends string>(value: null | T | undefined): value is T =>
  value !== undefined && value !== null && value !== "";
