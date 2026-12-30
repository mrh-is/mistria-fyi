import { describe, expect, it, vi } from "vitest";

import { buildRawSav, u64LE } from "#lib/test-utils/sav.js";

import { MAX_COMPRESSED_SIZE, parseSavArchive, pruneSavArchive } from "./parse-sav.js";
import { SavArchiveError } from "./sav-archive-error.js";
import type { SavArchiveErrorDetail } from "./sav-archive-error.js";

// ─── Helpers ───────────────────────────────────────────────────────

/** The detail & message of the `SavArchiveError` that `parsing` must reject with. */
const savArchiveFailure = async (
  parsing: Promise<unknown>,
): Promise<{ detail: SavArchiveErrorDetail; message: string }> => {
  const rejected: unknown = await parsing.catch((error: unknown) => error);
  if (!(rejected instanceof SavArchiveError)) {
    throw new TypeError("Expected a SavArchiveError", { cause: rejected });
  }
  return { detail: rejected.detail, message: rejected.message };
};

const joinChunks = (chunks: Uint8Array[]): Uint8Array<ArrayBuffer> => {
  const totalLen = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const compressed = new Uint8Array(totalLen);
  let offset = 0;
  for (const chunk of chunks) {
    compressed.set(chunk, offset);
    offset += chunk.length;
  }

  return compressed;
};

/** Deflate-compress raw bytes and wrap as a File for parseSavArchive. */
const compressToFile = async (raw: Uint8Array, name = "test.sav"): Promise<File> => {
  const cs = new CompressionStream("deflate");
  const writer = cs.writable.getWriter();
  const reader = cs.readable.getReader();

  const writeAndClose = async () => {
    await writer.write(
      new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength) as Uint8Array<ArrayBuffer>,
    );
    await writer.close();
  };

  const drain = async () => {
    const chunks: Uint8Array[] = [];
    for (;;) {
      // oxlint-disable-next-line no-await-in-loop -- stream reads are inherently sequential
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      chunks.push(value);
    }
    return chunks;
  };

  const [, chunks] = await Promise.all([writeAndClose(), drain()]);
  return new File([joinChunks(chunks)], name);
};

// ─── parseSavArchive ──────────────────────────────────────────────────

describe("parseSavArchive: valid archives", () => {
  it.each([
    "game-123456-autosave.sav",
    "game-123456-1.sav",
    "GAME-123456-12.SAV",
    // Case-insensitive Unicode patterns also match ſ (the long s) as an “s”.
    "game-123456-1.\u017Fav",
  ])("retains the save number from %s without treating the slot as identity", async (name) => {
    const file = await compressToFile(buildRawSav({ player: { items_acquired: [] } }), name);

    await expect(parseSavArchive(file)).resolves.toHaveProperty("saveNumber", "123456");
  });

  it("imports a renamed save without inventing its number", async () => {
    const file = await compressToFile(buildRawSav({ player: { items_acquired: [] } }), "farm.sav");
    const bundle = await parseSavArchive(file);

    expect(bundle.saveNumber).toBeUndefined();
  });

  it("extracts player, gamedata, and quests entries", async () => {
    const player = { gold: 500, name: "TestPlayer" };
    const gamedata = { day: 5, season: "spring" };
    const quests = { active: ["quest1"] };

    const raw = buildRawSav({ gamedata, player, quests });
    const file = await compressToFile(raw);
    const bundle = await parseSavArchive(file);

    expect(bundle.player).toStrictEqual(player);
    expect(bundle.gamedata).toStrictEqual(gamedata);
    expect(bundle.quests).toStrictEqual(quests);
  });

  it("ignores non-recognized entries", async () => {
    const player = { name: "TestPlayer" };
    const raw = buildRawSav({ player, settings: { volume: 0.5 }, world: { rain: true } });
    const file = await compressToFile(raw);
    const bundle = await parseSavArchive(file);

    expect(bundle.player).toStrictEqual(player);
    expect(bundle).not.toHaveProperty("settings");
    expect(bundle).not.toHaveProperty("world");
  });

  it("works with only player entry", async () => {
    const raw = buildRawSav({ player: { name: "Solo" } });
    const file = await compressToFile(raw);
    const bundle = await parseSavArchive(file);

    expect(bundle.player).toStrictEqual({ name: "Solo" });
    expect(bundle.gamedata).toBeUndefined();
    expect(bundle.quests).toBeUndefined();
  });

  it("works with only gamedata entry", async () => {
    const raw = buildRawSav({ gamedata: { day: 1 } });
    const file = await compressToFile(raw);
    const bundle = await parseSavArchive(file);

    expect(bundle.gamedata).toStrictEqual({ day: 1 });
  });
});

describe("parseSavArchive: identity & invalid archives", () => {
  it("keeps the header & info entries that identify the save", async () => {
    const header = { name: "TestPlayer", playtime: 3600.5 };
    const info = { creation_version: { major: 1, minor: 0, patch: 8, pre: null } };
    const raw = buildRawSav({ header, info, player: { name: "Solo" } });
    const bundle = await parseSavArchive(await compressToFile(raw));

    expect(bundle.header).toStrictEqual(header);
    expect(bundle.info).toStrictEqual(info);
  });

  it("leaves out an unreadable identity entry rather than rejecting the save", async () => {
    const raw = buildRawSav({ header: "{not json", info: "[1, 2]", player: { name: "Solo" } });
    const bundle = await parseSavArchive(await compressToFile(raw));

    expect(bundle).toStrictEqual({ player: { name: "Solo" } });
  });

  it("needs a progress entry beside the identity entries", async () => {
    const file = await compressToFile(buildRawSav({ header: { playtime: 1 }, info: {} }));

    await expect(savArchiveFailure(parseSavArchive(file))).resolves.toStrictEqual({
      detail: {
        code: "no-save-data",
      },
      message: expect.stringMatching(/./u) as unknown,
    });
  });

  it("throws on file with no recognized entries", async () => {
    const raw = buildRawSav({ settings: { volume: 0.5 } });
    const file = await compressToFile(raw);

    await expect(savArchiveFailure(parseSavArchive(file))).resolves.toStrictEqual({
      detail: { code: "no-save-data" },
      message: expect.stringContaining("No recognized save data") as unknown,
    });
  });

  it("throws on truncated data", async () => {
    const raw = new Uint8Array([1, 2, 3]);
    const file = await compressToFile(raw);

    await expect(savArchiveFailure(parseSavArchive(file))).resolves.toStrictEqual({
      detail: {
        code: "corrupt",
      },
      message: expect.stringMatching(/./u) as unknown,
    });
  });

  it("handles empty entries object (zero entry count)", async () => {
    const raw = u64LE(0);
    const file = await compressToFile(raw);

    await expect(savArchiveFailure(parseSavArchive(file))).resolves.toStrictEqual({
      detail: { code: "no-save-data" },
      message: expect.stringContaining("No recognized save data") as unknown,
    });
  });

  it("handles entries with complex nested JSON", async () => {
    const player = {
      flags: { tutorialDone: true },
      inventory: [
        { count: 5, id: "item1" },
        { count: 1, id: "item2" },
      ],
      stats: { health: 100, stamina: 50 },
    };
    const raw = buildRawSav({ player });
    const file = await compressToFile(raw);
    const bundle = await parseSavArchive(file);

    expect(bundle.player).toStrictEqual(player);
  });
});

// ─── Size bounds ────────────────────────────────────────────────────

describe("parseSavArchive size bounds", () => {
  it("rejects a compressed file exceeding MAX_COMPRESSED_SIZE", async () => {
    const file = new File([], "huge.sav");
    Object.defineProperty(file, "size", { value: MAX_COMPRESSED_SIZE + 1 });
    const arrayBuffer = vi.spyOn(file, "arrayBuffer");

    await expect(savArchiveFailure(parseSavArchive(file))).resolves.toStrictEqual({
      detail: {
        code: "too-large",
        maxBytes: MAX_COMPRESSED_SIZE,
        sizeBytes: MAX_COMPRESSED_SIZE + 1,
      },
      message: expect.stringContaining("Save file is too large") as unknown,
    });

    expect(arrayBuffer).not.toHaveBeenCalled();
  });

  it("rejects decompressed data exceeding MAX_DECOMPRESSED_SIZE", async () => {
    const testDecompressedLimit = 1024;
    const expandedSize = testDecompressedLimit + 1;
    // All zeros, which compress extremely well
    const raw = new Uint8Array(expandedSize);
    const file = await compressToFile(raw);

    // Verify our test data actually fits under the compressed limit
    const compressedBlob = await file.arrayBuffer();

    expect(compressedBlob.byteLength).toBeLessThan(MAX_COMPRESSED_SIZE);

    await expect(
      savArchiveFailure(
        parseSavArchive(file, {
          maxCompressedSize: MAX_COMPRESSED_SIZE,
          maxDecompressedSize: testDecompressedLimit,
        }),
      ),
    ).resolves.toStrictEqual({
      detail: { code: "decompressed-too-large", maxBytes: testDecompressedLimit },
      message: expect.stringContaining(
        "Decompressed save data exceeds the maximum supported size",
      ) as unknown,
    });
  });

  it("accepts a valid save well within both limits", async () => {
    const raw = buildRawSav({ player: { name: "Normal" } });
    const file = await compressToFile(raw);
    const bundle = await parseSavArchive(file);

    expect(bundle.player).toStrictEqual({ name: "Normal" });
  });

  it("reports corrupt non-deflate data as corrupt", async () => {
    // Random bytes that are not valid deflate
    const garbage = new Uint8Array([0xde, 0xad, 0xbe, 0xef, 0x01, 0x02, 0x03, 0x04]);
    const file = new File([garbage], "corrupt.sav");

    await expect(savArchiveFailure(parseSavArchive(file))).resolves.toStrictEqual({
      detail: {
        code: "corrupt",
      },
      message: expect.stringMatching(/./u) as unknown,
    });
  });

  it.each([
    ["is not JSON", "{not json"],
    ["is not an object", "[1, 2]"],
  ])("reports a recognized entry that %s as an invalid entry", async (_label, text) => {
    const file = await compressToFile(buildRawSav({ quests: text }));

    await expect(savArchiveFailure(parseSavArchive(file))).resolves.toStrictEqual({
      detail: {
        code: "invalid-entry",
        entry: "quests",
      },
      message: expect.stringMatching(/./u) as unknown,
    });
  });
});

// ─── pruneSavArchive ──────────────────────────────────────────────────

const pruned = async (entries: Record<string, object | string>): Promise<File> => {
  const file = await compressToFile(buildRawSav(entries), "game-123456-autosave.sav");
  return new File([await pruneSavArchive(file)], file.name);
};

const pruneSampleArchive = async () => {
  const keptQuests = { completed_quests: ["a"] };
  const result = await pruned({
    date_photos: { photos: 1 },
    farm: { tiles: 2 },
    game_stats: { stats: 3 },
    gamedata: { date: 4 },
    quests: keptQuests,
    unknown_section: { kept: true },
  });

  return { keptQuests, result };
};

describe(pruneSavArchive, () => {
  it("keeps the archive’s game data & quests after pruning", async () => {
    const { keptQuests, result } = await pruneSampleArchive();
    const bundle = await parseSavArchive(result);

    expect(bundle.gamedata).toStrictEqual({ date: 4 });
    expect(bundle.quests).toStrictEqual(keptQuests);
  });

  it("drops unread sections, keeps unknown sections, & updates the archive count", async () => {
    const { result } = await pruneSampleArchive();
    const stream = result.stream().pipeThrough(new DecompressionStream("deflate"));
    const text = new TextDecoder().decode(await new Response(stream).arrayBuffer());

    expect(text).toContain("unknown_section");
    expect(text).not.toContain("game_stats");
    expect(text).not.toContain("date_photos");
    expect(text).not.toContain("tiles");

    // Six entries went in & the count says three came out.
    const bytes = new TextEncoder().encode(text);

    expect(new DataView(bytes.buffer).getUint8(0)).toBe(3);
  });

  it("keeps entries it can't parse as they were", async () => {
    const result = await pruned({ gamedata: { date: 4 }, opaque: "{not json" });
    const stream = result.stream().pipeThrough(new DecompressionStream("deflate"));

    expect(new TextDecoder().decode(await new Response(stream).arrayBuffer())).toContain(
      "{not json",
    );
  });

  it("refuses what isn't a save", async () => {
    const file = new File(["nope"], "a.sav");

    await expect(savArchiveFailure(pruneSavArchive(file))).resolves.toStrictEqual({
      detail: { code: "corrupt" },
      message: expect.stringMatching(/./u) as unknown,
    });

    const noProgress = await compressToFile(buildRawSav({ farm: {} }));

    await expect(savArchiveFailure(pruneSavArchive(noProgress))).resolves.toStrictEqual({
      detail: {
        code: "no-save-data",
      },
      message: expect.stringMatching(/./u) as unknown,
    });
  });
});
