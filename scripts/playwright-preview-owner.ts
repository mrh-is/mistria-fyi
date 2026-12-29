// Fingerprints the Playwright preview server so a run never tests another checkout by accident.
//
// The preview wrapper (`playwright-preview.ts`) stamps the checkout path into the build output,
// where `vite preview` serves it as a static file. The Playwright config probes that file before
// starting its own server: Playwright launches `webServer` before `globalSetup`, so the probe
// has to run synchronously while the config loads. See #330.
import { execFileSync } from "node:child_process";

import { HTTP_OK } from "#lib/utils/http-status.ts";
import { anything, nullable, number, object, parseJson } from "#scripts/lib/check-json";

/** Served from the preview root; lives only in the local build output, never in `static/`. */
const OWNER_FILE = "playwright-owner.json";

interface PreviewOwner {
  readonly checkout: string;
  readonly startedAt: string;
}

type PreviewProbe =
  | { readonly kind: "foreign"; readonly status: number }
  | { readonly kind: "owner"; readonly owner: PreviewOwner }
  | { readonly kind: "unreachable" };

/** Explains why a run must not proceed against the server on the port, or `undefined` when it's free. */
const assessPreviewProbe = (
  probe: PreviewProbe,
  url: string,
  checkout: string,
): string | undefined => {
  switch (probe.kind) {
    case "foreign": {
      return (
        `${url} is already served by something that is not a Playwright preview ` +
        `(HTTP ${String(probe.status)} for /${OWNER_FILE}). ` +
        "Stop that process or set PLAYWRIGHT_PORT to a free port."
      );
    }
    case "owner": {
      if (probe.owner.checkout === checkout) {
        return (
          `${url} is still served by a Playwright preview from this checkout ` +
          `(started ${probe.owner.startedAt}). Stop it before starting another run.`
        );
      }
      return (
        `${url} is served by a Playwright preview from a different checkout:\n` +
        `  ${probe.owner.checkout}\n` +
        `This run would test that checkout instead of ${checkout}. ` +
        "Stop the other preview or set PLAYWRIGHT_PORT to a free port."
      );
    }
    case "unreachable": {
      return undefined;
    }
  }
};

/** Turns the owner file's HTTP response into a probe result. */
const classifyOwnerResponse = (status: number, body: unknown): PreviewProbe => {
  if (status !== HTTP_OK) {
    return { kind: "foreign", status };
  }
  if (
    typeof body === "object" &&
    body !== null &&
    "checkout" in body &&
    typeof body.checkout === "string" &&
    "startedAt" in body &&
    typeof body.startedAt === "string"
  ) {
    return { kind: "owner", owner: { checkout: body.checkout, startedAt: body.startedAt } };
  }
  return { kind: "foreign", status };
};

// Runs in a child process so the config can await nothing: prints `{status, body}` or `null`.
const probeSource = `
const url = process.argv[1];
const response = await fetch(url).catch(() => null);
if (response === null) { process.stdout.write("null"); }
else {
  const body = await response.json().catch(() => null);
  process.stdout.write(JSON.stringify({ status: response.status, body }));
}
`;

const probeResult = nullable(
  object<{ body: unknown; status: number }>({ body: anything, status: number }),
);

/** Synchronously checks who, if anyone, is serving the preview URL. */
const probePreviewOwner = (baseUrl: string): PreviewProbe => {
  const output = execFileSync(
    process.execPath,
    ["--input-type=module", "--eval", probeSource, `${baseUrl}/${OWNER_FILE}`],
    { encoding: "utf8", timeout: 5000 },
  );
  const result = parseJson(output, "preview probe", probeResult);
  if (result === null) {
    return { kind: "unreachable" };
  }
  return classifyOwnerResponse(result.status, result.body);
};

export { assessPreviewProbe, classifyOwnerResponse, OWNER_FILE, probePreviewOwner };
export type { PreviewOwner, PreviewProbe };
