/**
 * The persisted progress blob, which is also the JSON backup. This module is the reader both storage
 * hydration & backup restore go through. Its folder holds the Valibot schemas, the numbered
 * migrations that bring an older blob up to this build's version, & the serializer. The repository
 * owns storage access & the persistence lifecycle; these modules only turn text into progress & back.
 *
 * Each way data enters the store keeps a thin policy above validation:
 *
 * - **Hydration repairs** (`"repair"`): a malformed value falls back to its default, a malformed
 *   record entry is dropped, and only an unreadable structure is quarantined.
 * - **Backup restore is strict** (`"strict"`): any malformed or out-of-domain value rejects the whole
 *   document, so a restore never half-applies.
 * - **Save import warns** (`#lib/engine/import-save.js`): it reads the game's save, not this blob.
 *
 * Neither policy drops an ID this build's tracker data doesn't know: those entries are retained
 * beside the progress & written back, so a renamed or newer ID survives until a migration or a
 * newer build claims it.
 */

import { safeParse } from "valibot";

import { CURRENT_SERIALIZATION_VERSION } from "#lib/types/user-progress.js";
import type { Stateful } from "#lib/utils/mutable.js";

import type { AdoptedProgress } from "./progress-storage/loaded-progress.js";
import { isPlainObject, migrateDocument } from "./progress-storage/migrations.js";
import type { StoredDocument } from "./progress-storage/migrations.js";
import { normalizeBlob } from "./progress-storage/normalize.js";
import type { IngressPolicy } from "./progress-storage/schemas.js";
import { EnvelopeSchema, SCHEMAS } from "./progress-storage/schemas.js";

/** Why a document couldn't be read; unreadable stored data is quarantined. */
type UnreadableKind = "invalid-fields" | "malformed-json";

type ProgressReadResult =
  | { readonly error: UnreadableKind; readonly kind: "unreadable" }
  | { readonly kind: "newer"; readonly version: number }
  | { readonly kind: "ok"; readonly loaded: Stateful<AdoptedProgress> };

/**
 * Reads a stored blob or backup: parse, dispatch on its version, migrate it to this build's, then
 * validate under `policy` & normalize against tracker data. A version above this build's is
 * reported as `newer` rather than read, so a stale tab or old build never overwrites it.
 */
const readProgressBlob = (json: string, policy: IngressPolicy): ProgressReadResult => {
  const parsed = parseObject(json);
  if (!parsed) {
    return { error: "malformed-json", kind: "unreadable" };
  }
  const envelope = safeParse(EnvelopeSchema, parsed);
  if (!envelope.success) {
    return { error: "invalid-fields", kind: "unreadable" };
  }
  const { version } = envelope.output;
  return version > CURRENT_SERIALIZATION_VERSION
    ? { kind: "newer", version }
    : readMigrated(migrateDocument(envelope.output, version), policy);
};

const parseObject = (json: string): object | undefined => {
  try {
    const parsed: unknown = JSON.parse(json);
    return typeof parsed === "object" && parsed !== null ? parsed : undefined;
  } catch {
    return undefined;
  }
};

const readMigrated = (migrated: StoredDocument, policy: IngressPolicy): ProgressReadResult => {
  const blob = safeParse(SCHEMAS[policy], migrated);
  if (!blob.success) {
    return { error: "invalid-fields", kind: "unreadable" };
  }
  const loaded = normalizeBlob(blob.output);
  if (policy === "repair") {
    loaded.local = keepStoredKeyOrder(migrated.local, loaded.local);
  }
  return { kind: "ok", loaded };
};

/** Keep validated local values in storage order so a key reorder alone cannot trigger auto-save. */
const keepStoredKeyOrder = (
  stored: unknown,
  validated: Readonly<Record<string, unknown>>,
): Record<string, unknown> => {
  if (!isPlainObject(stored)) {
    return validated;
  }
  const keys = new Set([...Object.keys(stored), ...Object.keys(validated)]);
  return Object.fromEntries(
    [...keys]
      .filter((key) => Object.hasOwn(validated, key))
      .map((key) => {
        const value = validated[key];
        return [
          key,
          value !== stored[key] && isPlainObject(value)
            ? keepStoredKeyOrder(stored[key], value)
            : value,
        ];
      }),
  );
};

export { readProgressBlob };
export type { ProgressReadResult, UnreadableKind };
