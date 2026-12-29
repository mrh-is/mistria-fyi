import { hasText } from "#lib/utils/has-text.js";

import type { AcquisitionReferenceKind } from "../reference-index.js";
import type { ConditionValidationContext, ValidationScope } from "./diagnostics.js";
import { malformed } from "./diagnostics.js";
import { reference, requireRecord } from "./fields.js";
import { isRecord, sortedEntries } from "./json-values.js";
import { validateSource } from "./sources.js";
import { validateEntityVisibility } from "./visibility.js";

interface EntityValidationContext extends ValidationScope {
  readonly options?: EntityCollectionOptions;
}

/** Options for one collection of entities that carry `sources` and an optional `visibility`. */
interface EntityCollectionOptions {
  /** Emits `missing-source` when an entity has an empty `sources` array. */
  readonly missingSourceLabel?: string;
  /** The registry each entity's own ID must resolve in. */
  readonly selfKind?: AcquisitionReferenceKind;
}

const validateEntitySources = (
  entity: Readonly<Record<string, unknown>>,
  {
    targetId,
    entityPath,
    options,
  }: Readonly<{ entityPath: string; options: EntityCollectionOptions; targetId: string }>,
  {
    references,
    diagnostics,
  }: Pick<ConditionValidationContext<object>, "diagnostics" | "references">,
): void => {
  const entitySources = entity.sources;
  if (!Array.isArray(entitySources)) {
    malformed("Expected an array of acquisition sources", {
      diagnostics,
      fieldPath: `${entityPath}.sources`,
      targetId,
    });
    return;
  }
  if (hasText(options.missingSourceLabel) && entitySources.length === 0) {
    diagnostics.push({
      fieldPath: `${entityPath}.sources`,
      kind: "missing-source",
      message: `${options.missingSourceLabel} "${targetId}" has no acquisition sources`,
      targetId,
    });
  }
  for (const [index, source] of entitySources.entries()) {
    validateSource(source, {
      diagnostics,
      fieldPath: `${entityPath}.sources[${index}]`,
      references,
      targetId,
    });
  }
};

const validateEntities = (
  collectionPath: string,
  entities: unknown,
  { references, diagnostics, options = {} }: EntityValidationContext,
): void => {
  const record = requireRecord(entities, {
    diagnostics,
    fieldPath: collectionPath,
    targetId: collectionPath,
  });
  if (!record) {
    return;
  }
  const validateTarget = (targetId: string, entity: unknown): void => {
    const entityPath = `${collectionPath}.${targetId}`;
    if (options.selfKind) {
      reference(options.selfKind, targetId, {
        diagnostics,
        fieldPath: entityPath,
        references,
        targetId,
      });
    }
    if (!isRecord(entity)) {
      malformed("Expected an entity object", { diagnostics, fieldPath: entityPath, targetId });
      return;
    }
    validateEntityVisibility(entity, { diagnostics, entityPath, references, targetId });
    validateEntitySources(entity, { entityPath, options, targetId }, { diagnostics, references });
  };
  for (const [targetId, entity] of sortedEntries(record)) {
    validateTarget(targetId, entity);
  }
};

export { validateEntities };
