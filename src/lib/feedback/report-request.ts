import { isRecord } from "#lib/utils/record.js";

const CLIENT_TIMEOUT_MS = 15_000;

type Receipt =
  | { readonly dryRun: true }
  | { readonly dryRun?: undefined; readonly emailSaved?: boolean; readonly issueUrl: string };

/** What the server said about a report it refused, or why no answer came. */
type ReportFailure =
  | { readonly message: string | undefined; readonly reason: "refused" }
  | { readonly reason: "offline" | "timeout" };

type ReportResult = { readonly failure: ReportFailure } | { readonly receipt: Receipt };

const postReport = async (body: string, signal: AbortSignal): Promise<ReportResult> => {
  try {
    const response = await fetch("/api/feedback", {
      body,
      headers: { "Content-Type": "application/json" },
      method: "POST",
      signal,
    });
    if (response.ok) {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- our own endpoint, deployed with this code, writes the receipt
      return { receipt: (await response.json()) as Receipt };
    }
    const data: unknown = await response.json().catch((): undefined => undefined);
    const message = isRecord(data) && typeof data.message === "string" ? data.message : undefined;
    return { failure: { message, reason: "refused" } };
  } catch (error) {
    const aborted = error instanceof Error && error.name === "AbortError";
    return { failure: { reason: aborted ? "timeout" : "offline" } };
  }
};

/** Sends one report at a time. A new one aborts the last, & each is dropped when time runs out. */
class ReportRequest {
  #controller: AbortController | undefined;
  #timeout: ReturnType<typeof setTimeout> | undefined;

  send(body: string): Promise<ReportResult> {
    this.abort();
    const controller = new AbortController();
    this.#controller = controller;
    this.#timeout = setTimeout(() => {
      controller.abort();
    }, CLIENT_TIMEOUT_MS);
    return postReport(body, controller.signal);
  }

  abort(): void {
    this.#controller?.abort();
    clearTimeout(this.#timeout);
  }

  /** Clears the timer & forgets the finished request. */
  finish(): void {
    clearTimeout(this.#timeout);
    this.#controller = undefined;
  }
}

export { ReportRequest };
export type { Receipt, ReportFailure, ReportResult };
