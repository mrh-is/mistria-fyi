import { isRecord, lookup } from "#lib/utils/record.js";

import type { SourceFieldLocation } from "../data-shapes.js";
import type { CutsceneQuestMap } from "../extract/cutscene-quest-map.js";
import type { ResolutionState } from "../extractor-helpers.js";

/**
 * Empty top-level definition tables identify primitive predicate names; nonempty tables identify
 * named definitions.
 */
type NamedRequirementDefinitions = Record<string, Record<string, unknown>>;

/**
 * Reusable native-requirement dependencies. Collectors will share one context once they migrate
 * to availability conditions.
 */
interface RequirementContext extends RequirementDefinitions {
  cutsceneMap: CutsceneQuestMap;
}

interface RequirementDefinitions {
  namedRequirements: NamedRequirementDefinitions;
  primitivePredicates: Set<string>;
}

/**
 * Requirements normalize into an expression tree. Missing, null, and empty objects become
 * `{ all: [] }`, an unconstrained true expression. Sibling keys imply `all`; an `or` array
 * implies `any`; and `invert` implies `not`. A single-object `or` parses directly rather than
 * gaining a redundant `any` wrapper.
 */
type RequirementExpression =
  | { all: RequirementExpression[] }
  | { any: RequirementExpression[] }
  | { not: RequirementExpression }
  | { predicate: string; value: unknown };

interface RequirementResolutionContext {
  cache: Map<string, RequirementExpression>;
  namedRequirements: NamedRequirementDefinitions;
  primitivePredicates: Set<string>;
  resolutionStateByName: Map<string, ResolutionState>;
}

const buildRequirementDefinitions = (
  requirementsData: Record<string, unknown>,
): RequirementDefinitions => {
  const primitivePredicates = new Set<string>();
  const namedRequirements: NamedRequirementDefinitions = {};

  const addRequirement = (key: string, value: unknown): void => {
    if (!isRecord(value)) {
      return;
    }
    if (Object.keys(value).length === 0) {
      primitivePredicates.add(key);
    } else {
      namedRequirements[key] = value;
    }
  };
  for (const [key, value] of Object.entries(requirementsData)) {
    addRequirement(key, value);
  }

  return { namedRequirements, primitivePredicates };
};

const createRequirementContext = (
  requirementsData: Record<string, unknown> | undefined,
  cutsceneMap: CutsceneQuestMap = {},
): RequirementContext => ({ ...buildRequirementDefinitions(requirementsData ?? {}), cutsceneMap });

const parseRequirements = (
  value: unknown,
  namedRequirements: NamedRequirementDefinitions,
  primitivePredicates: Set<string>,
  context: SourceFieldLocation,
): RequirementExpression => {
  if (value === undefined || value === null) {
    return { all: [] };
  }
  if (!isRecord(value)) {
    throw new TypeError(
      `Expected requirements object for ${context.entityId ?? context.fieldPath} in ${context.sourcePath}, got ${typeof value}`,
    );
  }

  const requirementResolutionContext: RequirementResolutionContext = {
    cache: new Map(),
    namedRequirements,
    primitivePredicates,
    resolutionStateByName: new Map(),
  };

  return parseRequirementObject(value, requirementResolutionContext, context, []);
};

const parseInvert = (
  val: unknown,
  requirementResolutionContext: RequirementResolutionContext,
  context: SourceFieldLocation,
  namedRequirementStack: string[],
): RequirementExpression => {
  if (!isRecord(val)) {
    throw new Error(`Expected object for "invert" in ${context.sourcePath}, got ${typeof val}`);
  }
  const inner = parseRequirementObject(
    val,
    requirementResolutionContext,
    context,
    namedRequirementStack,
  );
  return { not: inner };
};

const parseOr = (
  val: unknown,
  requirementResolutionContext: RequirementResolutionContext,
  context: SourceFieldLocation,
  namedRequirementStack: string[],
): RequirementExpression => {
  if (Array.isArray(val)) {
    const alternatives: RequirementExpression[] = val.map((entry) => {
      if (isRecord(entry)) {
        return parseRequirementObject(
          entry,
          requirementResolutionContext,
          context,
          namedRequirementStack,
        );
      }
      throw new Error(`Expected object in or-array in ${context.sourcePath}, got ${typeof entry}`);
    });
    return { any: alternatives };
  }
  if (isRecord(val)) {
    // Single-entry or (e.g., or = { ... })
    return parseRequirementObject(
      val,
      requirementResolutionContext,
      context,
      namedRequirementStack,
    );
  }
  throw new Error(`Expected array or object for "or" in ${context.sourcePath}, got ${typeof val}`);
};

interface RequirementEntryContext {
  context: SourceFieldLocation;
  namedRequirementStack: string[];
  requirementResolutionContext: RequirementResolutionContext;
}

const parseNamedOrPrimitive = (
  [key, val]: [string, unknown],
  { context, namedRequirementStack, requirementResolutionContext }: RequirementEntryContext,
): RequirementExpression => {
  if (
    !requirementResolutionContext.primitivePredicates.has(key) &&
    Object.hasOwn(requirementResolutionContext.namedRequirements, key)
  ) {
    if (val !== true) {
      throw new Error(
        `Named requirement "${key}" must be true (boolean), got ${typeof val} in ${context.sourcePath}`,
      );
    }
    return resolveNamed(key, requirementResolutionContext, context, namedRequirementStack);
  }
  // Dotted keys can be predicates with nested values (e.g., reached_skill_level.ranching = 20),
  // and all otherwise-unknown keys become predicate leaves.
  return { predicate: key, value: val };
};

const parseRequirementEntry = (
  [key, val]: [string, unknown],
  state: RequirementEntryContext,
): RequirementExpression => {
  const { context, namedRequirementStack, requirementResolutionContext } = state;
  if (key === "or") {
    return parseOr(val, requirementResolutionContext, context, namedRequirementStack);
  }
  if (key === "invert") {
    return parseInvert(val, requirementResolutionContext, context, namedRequirementStack);
  }
  return parseNamedOrPrimitive([key, val], state);
};

/**
 * Named references must be literal `true`, are expanded recursively, are memoized, and report
 * cycles. Unknown keys deliberately remain predicate leaves for forward compatibility; this
 * layer does not schema-validate primitive payloads.
 */
const parseRequirementObject = (
  obj: Record<string, unknown>,
  requirementResolutionContext: RequirementResolutionContext,
  context: SourceFieldLocation,
  namedRequirementStack: string[],
): RequirementExpression => {
  const state = { context, namedRequirementStack, requirementResolutionContext };
  const conjuncts = Object.entries(obj).map((entry) => parseRequirementEntry(entry, state));
  return conjuncts.length === 1 ? conjuncts[0] : { all: conjuncts };
};

const requireNamedBody = (
  name: string,
  { context, namedRequirementStack, requirementResolutionContext }: RequirementEntryContext,
) => {
  const currentState = requirementResolutionContext.resolutionStateByName.get(name);
  if (currentState === "visiting") {
    const cycle = [...namedRequirementStack, name].join(" -> ");
    throw new Error(`Requirement cycle: ${cycle} in ${context.sourcePath}`);
  }

  const body = lookup(requirementResolutionContext.namedRequirements, name);
  if (!body) {
    throw new Error(
      `Unknown requirement "${name}" referenced by ${context.entityId ?? context.fieldPath} in ${context.sourcePath}`,
    );
  }
  return body;
};

const resolveNamed = (
  name: string,
  requirementResolutionContext: RequirementResolutionContext,
  context: SourceFieldLocation,
  namedRequirementStack: string[],
): RequirementExpression => {
  const cached = requirementResolutionContext.cache.get(name);
  if (cached) {
    return cached;
  }

  const body = requireNamedBody(name, {
    context,
    namedRequirementStack,
    requirementResolutionContext,
  });
  requirementResolutionContext.resolutionStateByName.set(name, "visiting");
  const newStack = [...namedRequirementStack, name];
  const resolved = parseRequirementObject(body, requirementResolutionContext, context, newStack);
  requirementResolutionContext.resolutionStateByName.set(name, "resolved");
  requirementResolutionContext.cache.set(name, resolved);
  return resolved;
};

export { buildRequirementDefinitions, createRequirementContext, parseRequirements };
export type {
  NamedRequirementDefinitions,
  RequirementContext,
  RequirementDefinitions,
  RequirementExpression,
};
