import { describe, expect, it, vi } from "vitest";

const reporter = { error: () => {} };

/** Leaves a spy & a global stub behind, as a careless test would, & returns what they replaced. */
const leakMocks = () => {
  const originals = {
    error: reporter.error,
    global: Object.getOwnPropertyDescriptor(globalThis, "__vitestHygieneProbe"),
  };
  vi.spyOn(reporter, "error").mockReturnValue(undefined);
  vi.stubGlobal("__vitestHygieneProbe", "leaked stub");
  return originals;
};

// Leak while the file loads, before any test, so this checks Vitest's automatic cleanup before each
// test, independent of file order or worker scheduling.
const originals = leakMocks();

describe("vitest cleanup", () => {
  it("restores spies before a test runs", () => {
    expect(reporter.error).toBe(originals.error);
  });

  it("restores global stubs before a test runs", () => {
    expect(Object.getOwnPropertyDescriptor(globalThis, "__vitestHygieneProbe")).toStrictEqual(
      originals.global,
    );
  });
});
