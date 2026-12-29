import { describe, expect, it } from "vitest";

import { createDeferred } from "./deferred.js";

describe("createDeferred", () => {
  it("resolves its promise with the given value", async () => {
    const { promise, resolve } = createDeferred<string>();
    resolve("saved");

    await expect(promise).resolves.toBe("saved");
  });

  it("rejects its promise with the given error", async () => {
    const { promise, reject } = createDeferred<string>();
    reject(new Error("timed out"));

    await expect(promise).rejects.toThrow("timed out");
  });
});
