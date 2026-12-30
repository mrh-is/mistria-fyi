import { describe, expect, it } from "vitest";

import { progressAttachment } from "./progress-attachment.js";

const largeFarmAttachment = () => {
  const progress = {
    almanac: Array.from(
      { length: 4000 },
      (_value, index) => `long_game_item_identifier_${String(index)}`,
    ),
    provenance: Object.fromEntries(
      Array.from({ length: 4000 }, (_value, index) => [
        `almanac/long_game_item_identifier_${String(index)}`,
        { playtime: 42, source: "save" },
      ]),
    ),
    renown: 7,
  };
  const attachment = progressAttachment(progress);
  return { attachment, progress };
};

describe("feedback progress redaction", () => {
  it("summarizes a large farm, marks replaced fields, & preserves renown", () => {
    const { attachment } = largeFarmAttachment();

    expect(new TextEncoder().encode(JSON.stringify(attachment)).byteLength).toBeLessThanOrEqual(
      32 * 1024,
    );
    expect(attachment.provenance).toMatchObject({
      byField: { almanac: { save: 4000 } },
      count: 4000,
      summarized: true,
    });
    expect(attachment.almanac).toStrictEqual({ count: 4000, summarized: true });
    expect(attachment.renown).toBe(7);
  });

  it("projects the same summary again without shortening the original almanac", () => {
    const { attachment, progress } = largeFarmAttachment();

    expect(progressAttachment(attachment)).toStrictEqual(attachment);
    expect(progress.almanac).toHaveLength(4000);
  });

  it("drops unclassified top-level and history fields", () => {
    expect(
      progressAttachment({
        almanac: ["future_game_item"],
        futureField: { characterName: "Private Person" },
        lastImport: { farmName: "Private Farm" },
        provenance: {
          renown: {
            farmName: "Private Farm",
            obtainedSource: "manual",
            playtime: 42,
            source: "save",
          },
        },
        resolutions: { renown: { privateReceipt: "secret", saveValue: 7 } },
      }),
    ).toStrictEqual({
      almanac: ["future_game_item"],
      provenance: { renown: { obtainedSource: "manual", playtime: "[redacted]", source: "save" } },
      resolutions: { renown: { saveValue: 7 } },
    });
  });

  it("preserves missing playtime fields, game IDs, and non-playtime numeric facts", () => {
    const progress = {
      almanac: ["future_item_2027_01_02"],
      provenance: { "almanac/future_item_2027_01_02": { source: "manual" } },
      renown: 1234,
    };

    expect(progressAttachment(progress)).toStrictEqual(progress);
  });

  it("redacts by source key regardless of the value, without mutating the backup", () => {
    const progress = {
      lastSavePlaytime: 0,
      provenance: {
        first: { playtime: { unexpected: "private-value" }, source: "save" },
        second: { playtime: "[redacted]", source: "manual" },
      },
      renown: 1234,
    };
    const redacted = progressAttachment(progress);

    expect(redacted).toStrictEqual({
      lastSavePlaytime: "[redacted]",
      provenance: {
        first: { playtime: "[redacted]", source: "save" },
        second: { playtime: "[redacted]", source: "manual" },
      },
      renown: 1234,
    });
    expect(progress.lastSavePlaytime).toBe(0);
    expect(progress.provenance.first.playtime).toStrictEqual({ unexpected: "private-value" });
    expect(progressAttachment(redacted)).toStrictEqual(redacted);
  });
});
