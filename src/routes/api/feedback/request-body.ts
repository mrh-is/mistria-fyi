import { error as httpError } from "@sveltejs/kit";

import { HTTP_BAD_REQUEST } from "#lib/utils/http-status.js";

const MAX_PAYLOAD_BYTES = 102_400;

const readJsonBody = async (request: Request): Promise<unknown> => {
  if (request.headers.get("content-type")?.includes("application/json") !== true) {
    httpError(HTTP_BAD_REQUEST, "Content-Type must be application/json");
  }
  const contentLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_PAYLOAD_BYTES) {
    httpError(HTTP_BAD_REQUEST, "Request body too large");
  }
  const text = await readBodyWithLimit(request, MAX_PAYLOAD_BYTES);
  try {
    return JSON.parse(text) as unknown;
  } catch {
    httpError(HTTP_BAD_REQUEST, "Invalid JSON");
  }
};

const cancelQuietly = async (reader: ReadableStreamDefaultReader<Uint8Array>): Promise<void> => {
  try {
    await reader.cancel();
  } catch {
    // The body is already being rejected; a failed cancel changes nothing.
  }
};

const concatChunks = (chunks: readonly Uint8Array[]): Uint8Array => {
  let totalLength = 0;
  for (const chunk of chunks) {
    totalLength += chunk.byteLength;
  }
  const merged = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
};

const readChunks = async (
  reader: ReadableStreamDefaultReader<Uint8Array>,
  maxBytes: number,
): Promise<Uint8Array[]> => {
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  // oxlint-disable-next-line no-await-in-loop -- stream chunks must be read in order to enforce the size limit
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
    totalBytes += chunk.value.byteLength;
    if (totalBytes > maxBytes) {
      void cancelQuietly(reader);
      httpError(HTTP_BAD_REQUEST, "Request body too large");
    }
    chunks.push(chunk.value);
  }
  return chunks;
};

const readBodyWithLimit = async (request: Request, maxBytes: number): Promise<string> => {
  const reader = request.body?.getReader();
  if (!reader) {
    httpError(HTTP_BAD_REQUEST, "Request body is required");
  }
  const chunks = await readChunks(reader, maxBytes);
  return new TextDecoder().decode(chunks.length === 1 ? chunks[0] : concatChunks(chunks));
};

export { readJsonBody };
