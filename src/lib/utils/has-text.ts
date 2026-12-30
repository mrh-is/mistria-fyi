/** Whether a string is there & isn't empty. Use it where an empty string means the same as none. */
export const hasText = <Value extends string>(value: null | undefined | Value): value is Value =>
  value !== undefined && value !== null && value !== "";
