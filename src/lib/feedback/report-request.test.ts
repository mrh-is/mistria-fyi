import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ReportRequest } from "./report-request.js";

const answerWith = (response: Response): void => {
  vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValue(response));
};

/** A server that never answers, so only the request's own signal can end it. */
const neverAnswer = (): void => {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>((_url, init) => {
      const { promise, reject } = Promise.withResolvers<Response>();
      init?.signal?.addEventListener("abort", () => {
        reject(new DOMException("Aborted", "AbortError"));
      });
      return promise;
    }),
  );
};

describe("sending a feedback report", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns the server's receipt", async () => {
    answerWith(Response.json({ issueUrl: "https://example.com/1" }));

    await expect(new ReportRequest().send("{}")).resolves.toStrictEqual({
      receipt: { issueUrl: "https://example.com/1" },
    });
  });

  it("passes on the message of a refusal", async () => {
    answerWith(Response.json({ message: "Message is required" }, { status: 400 }));

    await expect(new ReportRequest().send("{}")).resolves.toStrictEqual({
      failure: { message: "Message is required", reason: "refused" },
    });
  });

  it.each(["<html>", "null", '{"message":5}'])(
    "reports a refusal with no message: %s",
    async (body) => {
      answerWith(new Response(body, { status: 500 }));

      await expect(new ReportRequest().send("{}")).resolves.toStrictEqual({
        failure: { message: undefined, reason: "refused" },
      });
    },
  );

  it("reports a network failure as offline", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockRejectedValue(new TypeError("Failed to fetch")),
    );

    await expect(new ReportRequest().send("{}")).resolves.toStrictEqual({
      failure: { reason: "offline" },
    });
  });

  it("gives up after 15 seconds", async () => {
    neverAnswer();
    const result = new ReportRequest().send("{}");
    await vi.advanceTimersByTimeAsync(15_000);

    await expect(result).resolves.toStrictEqual({ failure: { reason: "timeout" } });
  });

  it("aborts the last report when a new one starts", async () => {
    neverAnswer();
    const request = new ReportRequest();
    const first = request.send("{}");
    void request.send("{}");

    await expect(first).resolves.toStrictEqual({ failure: { reason: "timeout" } });
  });
});
