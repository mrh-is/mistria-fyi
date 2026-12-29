import { describe, expect, it } from "vitest";

import { messageParts } from "./message-parts.js";

const missingSecondSlot: Parameters<typeof messageParts>[0] = (slot) => {
  const first = slot("a");
  slot("b");
  return `Only ${first}.`;
};

describe(messageParts, () => {
  it("splits a rendered message at its slots, in the locale's word order", () => {
    const english = messageParts((slot) => `By ${slot("a")}, for ${slot("b")}.`);
    const japanese = messageParts((slot) => `${slot("b")}向け、${slot("a")}製。`);

    expect(english).toStrictEqual(["By ", { slot: "a" }, ", for ", { slot: "b" }, "."]);
    expect(japanese).toStrictEqual([{ slot: "b" }, "向け、", { slot: "a" }, "製。"]);
  });

  it("returns plain text when the message has no slots", () => {
    expect(messageParts(() => "Hello.")).toStrictEqual(["Hello."]);
  });

  it("throws when a message drops a slot it was given", () => {
    expect(() => messageParts(missingSecondSlot)).toThrow(/dropped.*b/u);
  });
});
