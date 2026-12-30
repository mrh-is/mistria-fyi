import { afterEach, describe, expect, it, vi } from "vitest";

import type { WranglerResult } from "#scripts/lib/r2-upload/wrangler";
import { checkR2Upload } from "#scripts/r2-check";

const quiet = () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  return vi.spyOn(console, "error").mockImplementation(() => {});
};

describe(checkR2Upload, () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("puts then deletes one probe object in the bucket", async () => {
    vi.stubEnv("R2_UPLOAD_TOKEN", "r2-admin");
    vi.stubEnv("R2_BUCKET", "staging");
    quiet();
    const calls: (readonly string[])[] = [];
    const run = (args: readonly string[]): Promise<WranglerResult> => {
      calls.push(args);
      return Promise.resolve({ ok: true, output: "" });
    };

    await expect(checkR2Upload(run)).resolves.toBe(0);

    expect(calls.map((args) => args.slice(0, 3))).toStrictEqual([
      ["r2", "object", "put"],
      ["r2", "object", "delete"],
    ]);
    expect(calls[0]?.[3]).toMatch(/^staging\/tmp\/r2-check-.+\.txt$/u);
    expect(calls[1]?.[3]).toBe(calls[0]?.[3]);
  });

  it("fails without a token & never runs Wrangler", async () => {
    vi.stubEnv("R2_UPLOAD_TOKEN", "");
    const errors = quiet();
    const run = vi.fn<(args: readonly string[]) => Promise<WranglerResult>>();

    await expect(checkR2Upload(run)).resolves.toBe(1);

    expect(run).not.toHaveBeenCalled();
    expect(errors).toHaveBeenCalledWith(expect.stringContaining("R2_UPLOAD_TOKEN is not set"));
  });

  it("still deletes the probe when the put fails, since the put may have written it", async () => {
    vi.stubEnv("R2_UPLOAD_TOKEN", "r2-admin");
    quiet();
    const run = vi.fn<(_args: readonly string[]) => Promise<WranglerResult>>((_args) =>
      Promise.resolve<WranglerResult>({ ok: false, output: "Authentication error" }),
    );

    await expect(checkR2Upload(run)).resolves.toBe(1);

    expect(run.mock.calls.map(([args]) => args[2])).toStrictEqual(["put", "delete"]);
  });

  it("fails & names the probe when the put succeeds but the delete fails", async () => {
    vi.stubEnv("R2_UPLOAD_TOKEN", "r2-admin");
    const errors = quiet();
    const run = vi.fn<(args: readonly string[]) => Promise<WranglerResult>>((args) =>
      Promise.resolve<WranglerResult>({ ok: args[2] === "put", output: "" }),
    );

    await expect(checkR2Upload(run)).resolves.toBe(1);

    expect(errors).toHaveBeenCalledWith(expect.stringContaining("could not delete it"));
  });
});
