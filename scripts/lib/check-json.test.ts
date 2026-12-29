import { describe, expect, it } from "vitest";

import {
  arrayOf,
  hasErrorCode,
  nullable,
  number,
  object,
  optional,
  parseJson,
  recordOf,
  string,
} from "./check-json.js";

interface Run {
  id: number;
  name?: string;
}

const run = object<Run>({ id: number, name: optional(string) });

describe("parseJson", () => {
  it("returns the value, with any field it doesn't check", () => {
    expect(parseJson('[{"id":1,"extra":true}]', "runs", arrayOf(run))).toStrictEqual([
      { extra: true, id: 1 },
    ]);
  });

  it.each([
    ['[{"id":"1"}]', "Expected a number for runs[0].id, got string"],
    ["[{}]", "Expected a number for runs[0].id, got undefined"],
    ['[{"id":1,"name":null}]', "Expected a string for runs[0].name, got null"],
    ["[[]]", "Expected an object for runs[0], got array"],
    ["{}", "Expected an array for runs, got object"],
  ])("names the location of a mismatch in %s", (text, message) => {
    expect(() => parseJson(text, "runs", arrayOf(run))).toThrow(message);
  });
});

describe("object", () => {
  it("reads only the value's own fields", () => {
    const check = object<{ toString?: string }>({ toString: optional(string) });

    expect(check({}, "run")).toStrictEqual({});
    expect(() => check({ toString: 1 }, "run")).toThrow(
      "Expected a string for run.toString, got number",
    );
  });
});

describe("nullable", () => {
  it("accepts null but not a missing value", () => {
    expect(nullable(string)(null, "cursor")).toBeNull();
    expect(() => nullable(string)(undefined, "cursor")).toThrow("Expected a string for cursor");
  });
});

describe("recordOf", () => {
  it("checks every value", () => {
    expect(recordOf(number)({ iron: 1 }, "counts")).toStrictEqual({ iron: 1 });
    expect(() => recordOf(number)({ iron: "1" }, "counts")).toThrow(
      "Expected a number for counts.iron, got string",
    );
  });
});

describe("hasErrorCode", () => {
  it("matches only an error with that code", () => {
    const missing = Object.assign(new Error("missing"), { code: "ENOENT" });

    expect(hasErrorCode(missing, "ENOENT")).toBe(true);
    expect(hasErrorCode(missing, "EPERM")).toBe(false);
    expect(hasErrorCode({ code: "ENOENT" }, "ENOENT")).toBe(false);
  });
});
