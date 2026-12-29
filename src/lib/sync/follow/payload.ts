import {
  finite,
  maxLength,
  minLength,
  minValue,
  number,
  optional,
  parse,
  pipe,
  safeInteger,
  safeParse,
  strictObject,
  string,
} from "valibot";

import { EnvelopeError } from "./envelope.js";

const U32_BYTES = 4;

const MAX_FILE_NAME_LENGTH = 255;

// ---------------------------------------------------------------------------------------------
// The payload inside an envelope

/** What travels inside the ciphertext beside the save, never beside it. */
interface SavePayloadHeader {
  /** The save file's name, e.g. `game-1315159680-autosave.sav`. */
  fileName: string;
  /** The save file's modification time, in Unix milliseconds. */
  modified: number;
  /** The save's in-game playtime, when the courier could read it. */
  playtime?: number;
}

interface SavePayload {
  header: SavePayloadHeader;
  /** The pruned save, in the save's own container format. */
  save: Uint8Array<ArrayBuffer>;
}

const PlaytimeSchema = pipe(number(), finite(), minValue(0));

const SavePayloadHeaderSchema = strictObject({
  fileName: pipe(string(), minLength(1), maxLength(MAX_FILE_NAME_LENGTH)),
  modified: pipe(number(), safeInteger(), minValue(0)),
  playtime: optional(PlaytimeSchema),
});

/** The plaintext: the header's JSON length (u32, big-endian), its UTF-8 JSON, then the save. */
const encodeSavePayload = ({ header, save }: SavePayload): Uint8Array<ArrayBuffer> => {
  const json = new TextEncoder().encode(JSON.stringify(parse(SavePayloadHeaderSchema, header)));
  const payload = new Uint8Array(U32_BYTES + json.length + save.length);
  new DataView(payload.buffer).setUint32(0, json.length);
  payload.set(json, U32_BYTES);
  payload.set(save, U32_BYTES + json.length);
  return payload;
};

const parsePayloadHeader = (json: Uint8Array<ArrayBuffer>): unknown => {
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(json));
  } catch (error) {
    throw new EnvelopeError("Payload header unreadable", { cause: error });
  }
};

const decodeSavePayload = (plaintext: Uint8Array<ArrayBuffer>): SavePayload => {
  if (plaintext.length < U32_BYTES) {
    throw new EnvelopeError("Payload too short");
  }
  const view = new DataView(plaintext.buffer, plaintext.byteOffset, plaintext.byteLength);
  const length = view.getUint32(0);
  if (U32_BYTES + length > plaintext.length) {
    throw new EnvelopeError("Payload header overruns");
  }
  const parsed = safeParse(
    SavePayloadHeaderSchema,
    parsePayloadHeader(plaintext.subarray(U32_BYTES, U32_BYTES + length)),
  );
  if (!parsed.success) {
    throw new EnvelopeError("Payload header invalid");
  }
  return { header: parsed.output, save: plaintext.slice(U32_BYTES + length) };
};

export { decodeSavePayload, encodeSavePayload };
export type { SavePayload, SavePayloadHeader };
