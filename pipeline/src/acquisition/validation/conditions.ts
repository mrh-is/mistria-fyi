import type { ConditionValidationContext, DiagnosticTarget } from "./diagnostics.js";
import { malformed } from "./diagnostics.js";
import { isRecord } from "./json-values.js";

const validateConditionFields = (
  value: Readonly<Record<string, unknown>>,
  {
    label,
    allowedFields,
    type,
  }: Readonly<{ allowedFields: readonly string[]; label: string; type: string }>,
  target: Pick<
    ConditionValidationContext<object | undefined>,
    "diagnostics" | "fieldPath" | "source" | "targetId"
  >,
): void => {
  const { fieldPath } = target;
  const allowed = new Set(["type", ...allowedFields]);
  for (const key of Object.getOwnPropertyNames(value)) {
    if (!allowed.has(key)) {
      malformed(`Unexpected field for ${type} ${label}`, {
        ...target,
        fieldPath: `${fieldPath}.${key}`,
      });
    }
  }
};

const isValidConditionObject = (
  value: unknown,
  kind: "availability" | "visibility",
  target: Omit<ConditionValidationContext<object | undefined>, "references">,
): value is Record<string, unknown> => {
  const { active } = target;
  if (!isRecord(value)) {
    malformed(
      kind === "availability"
        ? "Expected an availability object"
        : "Expected a visibility condition object",
      target,
    );
    return false;
  }
  if (active.has(value)) {
    malformed(`Expected an acyclic ${kind} tree`, target);
    return false;
  }
  return validateAvailabilityPropertyShape(value, target);
};

const validateConditionProperty = (
  [key, descriptor]: readonly [string, Readonly<PropertyDescriptor>],
  target: DiagnosticTarget,
): boolean => {
  const { fieldPath } = target;
  if (descriptor.enumerable !== true) {
    malformed("Expected an enumerable data property", {
      ...target,
      fieldPath: `${fieldPath}.${key}`,
    });
    return false;
  }
  if (!("value" in descriptor)) {
    malformed("Expected a data property", { ...target, fieldPath: `${fieldPath}.${key}` });
    return false;
  }
  return true;
};

const validateAvailabilityPropertyShape = (
  value: Readonly<Record<string, unknown>>,
  target: DiagnosticTarget,
): boolean => {
  let valid = true;
  if (Object.getOwnPropertySymbols(value).length > 0) {
    malformed("Expected a condition object without symbol properties", target);
    valid = false;
  }
  for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(value))) {
    valid = validateConditionProperty([key, descriptor], target) && valid;
  }
  return valid;
};

export { isValidConditionObject, validateConditionFields };
