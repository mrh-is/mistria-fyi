import type { Mutable } from "#lib/utils/mutable.js";
import { isRecord, lookup } from "#lib/utils/record.js";

import type { SourceFieldLocation } from "../data-shapes.js";
import type { CutsceneQuestMap } from "../extract/cutscene-quest-entry.js";
import type { ResolutionState } from "../extractor-helpers.js";

/**
 * Empty top-level definition tables identify primitive predicate names; nonempty tables identify
 * named definitions.
 */
type NamedRequirementDefinitions = Readonly<Record<string, Readonly<Record<string, unknown>>>>;

/**
 * Reusable native-requirement dependencies. Collectors will share one context once they migrate
 * to availability conditions.
 */
interface RequirementContext extends RequirementDefinitions {
  readonly cutsceneMap: CutsceneQuestMap;
}

interface RequirementDefinitions {
  readonly namedRequirements: NamedRequirementDefinitions;
  readonly primitivePredicates: ReadonlySet<string>;
}

/**
 * Requirements normalize into an expression tree. Missing, null, and empty objects become
 * `{ all: [] }`, an unconstrained true expression. Sibling keys imply `all`; an `or` array
 * implies `any`; and `invert` implies `not`. A single-object `or` parses directly rather than
 * gaining a redundant `any` wrapper.
 */
type RequirementExpression =
  | { readonly all: readonly RequirementExpression[] }
  | { readonly any: readonly RequirementExpression[] }
  | { readonly not: RequirementExpression }
  | { readonly predicate: string; readonly value: unknown };

interface RequirementResolutionContext {
  readonly cache: Mutable<Map<string, RequirementExpression>>;
  readonly namedRequirements: NamedRequirementDefinitions;
  readonly primitivePredicates: ReadonlySet<string>;
  readonly resolutionStateByName: Mutable<Map<string, ResolutionState>>;
}

const buildRequirementDefinitions = (
  requirementsData: Readonly<Record<string, unknown>>,
): RequirementDefinitions => {
  const primitivePredicates = new Set<string>();
  const namedRequirements: Mutable<NamedRequirementDefinitions> = {};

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
  requirementsData: Readonly<Record<string, unknown>> | undefined,
  cutsceneMap: CutsceneQuestMap = {},
): RequirementContext => ({ ...buildRequirementDefinitions(requirementsData ?? {}), cutsceneMap });

const parseRequirements = (
  value: unknown,
  { namedRequirements, primitivePredicates }: RequirementDefinitions,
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

  return parseRequirementObject(value, {
    context,
    namedRequirementStack: [],
    requirementResolutionContext,
  });
};

const parseInvert = (val: unknown, state: RequirementEntryContext): RequirementExpression => {
  const { context } = state;
  if (!isRecord(val)) {
    throw new Error(`Expected object for "invert" in ${context.sourcePath}, got ${typeof val}`);
  }
  const inner = parseRequirementObject(val, state);
  return { not: inner };
};

const parseOr = (val: unknown, state: RequirementEntryContext): RequirementExpression => {
  const { context } = state;
  if (Array.isArray(val)) {
    const alternatives: RequirementExpression[] = val.map((entry) => {
      if (isRecord(entry)) {
        return parseRequirementObject(entry, state);
      }
      throw new Error(`Expected object in or-array in ${context.sourcePath}, got ${typeof entry}`);
    });
    return { any: alternatives };
  }
  if (isRecord(val)) {
    // Single-entry or (e.g., or = { ... })
    return parseRequirementObject(val, state);
  }
  throw new Error(`Expected array or object for "or" in ${context.sourcePath}, got ${typeof val}`);
};

interface RequirementEntryContext {
  readonly context: SourceFieldLocation;
  readonly namedRequirementStack: readonly string[];
  readonly requirementResolutionContext: RequirementResolutionContext;
}

const parseNamedOrPrimitive = (
  [key, val]: readonly [string, unknown],
  state: RequirementEntryContext,
): RequirementExpression => {
  const { context, requirementResolutionContext } = state;
  if (
    !requirementResolutionContext.primitivePredicates.has(key) &&
    Object.hasOwn(requirementResolutionContext.namedRequirements, key)
  ) {
    if (val !== true) {
      throw new Error(
        `Named requirement "${key}" must be true (boolean), got ${typeof val} in ${context.sourcePath}`,
      );
    }
    return resolveNamed(key, state);
  }
  // Dotted keys can be predicates with nested values (e.g., reached_skill_level.ranching = 20),
  // and all otherwise-unknown keys become predicate leaves.
  return { predicate: key, value: val };
};

const parseRequirementEntry = (
  [key, val]: readonly [string, unknown],
  state: RequirementEntryContext,
): RequirementExpression => {
  if (key === "or") {
    return parseOr(val, state);
  }
  if (key === "invert") {
    return parseInvert(val, state);
  }
  return parseNamedOrPrimitive([key, val], state);
};

/**
 * Named references must be literal `true`, are expanded recursively, are memoized, and report
 * cycles. Unknown keys deliberately remain predicate leaves for forward compatibility; this
 * layer does not schema-validate primitive payloads.
 */
const parseRequirementObject = (
  obj: Readonly<Record<string, unknown>>,
  state: RequirementEntryContext,
): RequirementExpression => {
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

const resolveNamed = (name: string, state: RequirementEntryContext): RequirementExpression => {
  const { namedRequirementStack, requirementResolutionContext } = state;
  const cached = requirementResolutionContext.cache.get(name);
  if (cached) {
    return cached;
  }

  const body = requireNamedBody(name, state);
  requirementResolutionContext.resolutionStateByName.set(name, "visiting");
  const resolved = parseRequirementObject(body, {
    ...state,
    namedRequirementStack: [...namedRequirementStack, name],
  });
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
