interface CacheExchange {
  readonly request: Request;
  readonly response: Response;
}

/** Runs a cache write that never affects the response, even when it fails (a full quota). */
const bestEffort = async (write: () => Promise<void>): Promise<void> => {
  try {
    await write();
  } catch {
    // The response the player gets doesn't depend on the cache.
  }
};

export { bestEffort };
export type { CacheExchange };
