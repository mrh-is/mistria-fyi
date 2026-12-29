/** Prints each line as an error and flags the run as failed; callers return right after. */
const fail = (...lines: readonly string[]): void => {
  for (const line of lines) {
    console.error(line);
  }
  process.exitCode = 1;
};

export { fail };
