import type { Catalog, Option } from "#scripts/issue-fields/catalog";

type Update =
  | { readonly fieldId: string; readonly kind: "field"; readonly optionId: string | undefined }
  | { readonly kind: "status"; readonly statusId: string }
  | { readonly kind: "type"; readonly typeId: string | undefined };

const USAGE =
  "Usage: issue-fields get <number> | set <number> <name=value>... | claim <number> <agent> | release <number>\n" +
  "Names: status, type, or a field such as agent or area. Use name=- to clear a type or field.";

const find = (options: readonly Option[], wanted: string, label: string): Option => {
  const match = options.find((option) => option.name.toLowerCase() === wanted.toLowerCase());
  if (!match) {
    throw new Error(
      `Unknown ${label} "${wanted}". Choose one of: ${options.map((option) => option.name).join(", ")}.`,
    );
  }
  return match;
};

/** The mutation that sets `name` to `value`. A value of `-` clears it. */
const resolveUpdate = (name: string, value: string, catalog: Catalog): Update => {
  const key = name.toLowerCase();
  if (key === "status") {
    return { kind: "status", statusId: find(catalog.statuses, value, "status").id };
  }
  if (key === "type") {
    return {
      kind: "type",
      typeId: value === "-" ? undefined : find(catalog.types, value, "type").id,
    };
  }
  const field = catalog.fields.find((candidate) => candidate.name.toLowerCase() === key);
  if (!field) {
    const known = ["status", "type", ...catalog.fields.map((candidate) => candidate.name)];
    throw new Error(`Unknown name "${name}". Choose one of: ${known.join(", ")}.`);
  }
  return {
    fieldId: field.id,
    kind: "field",
    optionId: value === "-" ? undefined : find(field.options, value, field.name).id,
  };
};

/** Turns `name=value` pairs into mutations, resolving every name against the catalog. */
const resolveUpdates = (assignments: readonly string[], catalog: Catalog): Update[] =>
  assignments.map((assignment) => {
    const [name = "", ...rest] = assignment.split("=");
    const value = rest.join("=");
    if (!name || rest.length === 0 || !value) {
      throw new Error(`Expected name=value, got "${assignment}".`);
    }
    if (name.toLowerCase() === "status" && value === "-") {
      throw new Error("A status can't be cleared; set another one.");
    }
    return resolveUpdate(name, value, catalog);
  });

export { resolveUpdates, USAGE };
export type { Update };
