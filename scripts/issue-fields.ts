// Reads & writes an issue's status, type, & custom fields (Agent, Area, ...) through `gh api graphql`.
// `gh issue edit` can't set these yet. Delete this script once it can.
import "#scripts/lib/require-pinned-node";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

import { hasText } from "#lib/utils/has-text.ts";
import {
  anything,
  arrayOf,
  nullable,
  object,
  optional,
  parseJson,
  string,
} from "#scripts/lib/check-json";

interface Option {
  id: string;
  name: string;
}

interface Catalog {
  fields: { id: string; name: string; options: Option[] }[];
  statuses: Option[];
  types: Option[];
}

interface CatalogResponse {
  repository: {
    issueFields: { nodes: { id?: string; name?: string; options?: Option[] }[] };
    issueTypes: { nodes: Option[] };
    planningStatuses: { nodes: Option[] };
  };
}

interface ShowResponse {
  repository: {
    issue: {
      issueFieldValues: { nodes: { field?: { name: string } | null; name?: string }[] };
      issueType: { name: string } | null;
      status: { name: string } | null;
    };
  };
}

const named = object<{ name: string }>({ name: string });
const optionNode = object<Option>({ id: string, name: string });

const optionNodes = arrayOf(optionNode);
const optionList = object<{ nodes: Option[] }>({ nodes: optionNodes });

type IssueFields = CatalogResponse["repository"]["issueFields"];

const issueField = object<IssueFields["nodes"][number]>({
  id: optional(string),
  name: optional(string),
  options: optional(optionNodes),
});

const fieldList = object<IssueFields>({ nodes: arrayOf(issueField) });

const catalogResponse = object<CatalogResponse>({
  repository: object<CatalogResponse["repository"]>({
    issueFields: fieldList,
    issueTypes: optionList,
    planningStatuses: optionList,
  }),
});

const issueIdResponse = object<{ repository: { issue: { id: string } } }>({
  repository: object<{ issue: { id: string } }>({ issue: object<{ id: string }>({ id: string }) }),
});

type ShownIssue = ShowResponse["repository"]["issue"];

const fieldValue = object<ShownIssue["issueFieldValues"]["nodes"][number]>({
  // GitHub's schema lets a value have no field.
  field: optional(nullable(named)),
  name: optional(string),
});

const shownIssue = object<ShownIssue>({
  issueFieldValues: object<ShownIssue["issueFieldValues"]>({ nodes: arrayOf(fieldValue) }),
  issueType: nullable(named),
  status: nullable(named),
});

const showResponse = object<ShowResponse>({
  repository: object<ShowResponse["repository"]>({ issue: shownIssue }),
});

type Update =
  | { fieldId: string; kind: "field"; optionId: string | undefined }
  | { kind: "status"; statusId: string }
  | { kind: "type"; typeId: string | undefined };

const USAGE =
  "Usage: issue-fields get <number> | set <number> <name=value>... | claim <number> <agent> | release <number>\n" +
  "Names: status, type, or a field such as agent or area. Use name=- to clear a type or field.";

const find = (options: Option[], wanted: string, label: string): Option => {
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
const resolveUpdates = (assignments: string[], catalog: Catalog): Update[] =>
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

const graphql = (query: string, variables: Record<string, number | string> = {}): unknown => {
  const args = ["api", "graphql", "-f", `query=${query}`];
  for (const [key, value] of Object.entries(variables)) {
    // -F coerces numbers, booleans, null, & @files, so only numbers use it; strings stay literal.
    args.push(typeof value === "number" ? "-F" : "-f", `${key}=${value}`);
  }
  const output = execFileSync("gh", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
  return parseJson(output, "GitHub response", object<{ data: unknown }>({ data: anything })).data;
};

const repository = (): { name: string; owner: string } => {
  const slug = execFileSync(
    "gh",
    ["repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner"],
    {
      encoding: "utf8",
    },
  ).trim();
  const [owner = "", name = ""] = slug.split("/");
  return { name, owner };
};

const loadCatalog = (repo: { name: string; owner: string }): Catalog => {
  const response = graphql(
    `
      query ($owner: String!, $name: String!) {
        repository(owner: $owner, name: $name) {
          planningStatuses(first: 20) {
            nodes {
              id
              name
            }
          }
          issueTypes(first: 25) {
            nodes {
              id
              name
            }
          }
          issueFields(first: 25) {
            nodes {
              __typename
              ... on IssueFieldSingleSelect {
                id
                name
                options {
                  id
                  name
                }
              }
            }
          }
        }
      }
    `,
    { name: repo.name, owner: repo.owner },
  );
  const { repository: data } = catalogResponse(response, "GitHub response.data");
  return {
    fields: data.issueFields.nodes.flatMap((node) =>
      hasText(node.id) && hasText(node.name) && node.options
        ? [{ id: node.id, name: node.name, options: node.options }]
        : [],
    ),
    statuses: data.planningStatuses.nodes,
    types: data.issueTypes.nodes,
  };
};

const issueId = (repo: { name: string; owner: string }, number: string): string => {
  const response = graphql(
    "query($owner:String!,$name:String!,$issue:Int!){repository(owner:$owner,name:$name){issue(number:$issue){id}}}",
    { issue: Number(number), name: repo.name, owner: repo.owner },
  );
  return issueIdResponse(response, "GitHub response.data").repository.issue.id;
};

const apply = (id: string, updates: Update[]): void => {
  const fields = updates.filter((update) => update.kind === "field");
  for (const update of updates) {
    if (update.kind === "status") {
      graphql(
        "mutation($issue:ID!,$status:ID!){setIssueStatus(input:{issueId:$issue,statusId:$status}){clientMutationId}}",
        { issue: id, status: update.statusId },
      );
    } else if (update.kind === "type") {
      graphql(
        hasText(update.typeId)
          ? "mutation($issue:ID!,$type:ID){updateIssueIssueType(input:{issueId:$issue,issueTypeId:$type}){clientMutationId}}"
          : "mutation($issue:ID!){updateIssueIssueType(input:{issueId:$issue,issueTypeId:null}){clientMutationId}}",
        hasText(update.typeId) ? { issue: id, type: update.typeId } : { issue: id },
      );
    }
  }
  if (fields.length > 0) {
    const entries = fields
      .map((field) =>
        hasText(field.optionId)
          ? `{fieldId:${JSON.stringify(field.fieldId)},singleSelectOptionId:${JSON.stringify(field.optionId)}}`
          : `{fieldId:${JSON.stringify(field.fieldId)},delete:true}`,
      )
      .join(",");
    graphql(
      `mutation($issue:ID!){setIssueFieldValue(input:{issueId:$issue,issueFields:[${entries}]}){clientMutationId}}`,
      { issue: id },
    );
  }
};

interface IssueState {
  fields: Partial<Record<string, string>>;
  status: string | undefined;
  type: string | undefined;
}

/**
 * The issue's single-select values by field name. A value of another field type matches no fragment
 * in the query, so its node is empty.
 */
const namedFields = (issue: ShownIssue): IssueState["fields"] =>
  Object.fromEntries(
    issue.issueFieldValues.nodes.flatMap(({ field, name }) =>
      field && name !== undefined ? [[field.name, name]] : [],
    ),
  );

const readIssue = (number: string): IssueState => {
  const repo = repository();
  const response = graphql(
    `
      query ($owner: String!, $name: String!, $issue: Int!) {
        repository(owner: $owner, name: $name) {
          issue(number: $issue) {
            status {
              name
            }
            issueType {
              name
            }
            issueFieldValues(first: 20) {
              nodes {
                ... on IssueFieldSingleSelectValue {
                  name
                  field {
                    ... on IssueFieldSingleSelect {
                      name
                    }
                  }
                }
              }
            }
          }
        }
      }
    `,
    { issue: Number(number), name: repo.name, owner: repo.owner },
  );
  const { issue } = showResponse(response, "GitHub response.data").repository;
  return {
    fields: namedFields(issue),
    status: issue.status?.name,
    type: issue.issueType?.name,
  };
};

/** Throws when a name or value in `assignments` doesn't exist, without changing anything. */
const checkAssignments = (assignments: string[]): void => {
  resolveUpdates(assignments, loadCatalog(repository()));
};

const updateIssue = (number: string, assignments: string[]): void => {
  const repo = repository();
  const updates = resolveUpdates(assignments, loadCatalog(repo));
  apply(issueId(repo, number), updates);
};

/** The `name=value` pairs a command sets, or none when its arguments are wrong. */
const commandAssignments = (command: string, rest: string[]): string[] => {
  if (command === "release") {
    return ["status=Todo", "agent=-"];
  }
  if (command === "set") {
    return rest;
  }
  const [agent, ...extra] = rest;
  return agent && extra.length === 0 ? ["status=In progress", `agent=${agent}`] : [];
};

/** Prints an unset status or type as `null`; JSON would leave out the key. */
const nullWhenMissing = (_key: string, value: unknown): unknown =>
  // oxlint-disable-next-line unicorn/no-null -- the printed JSON needs it
  value === undefined ? null : value;

const issueFields = (args: string[]): void => {
  const [command = "", number = "", ...rest] = args;
  if (!/^[1-9]\d*$/u.test(number) || !["claim", "get", "release", "set"].includes(command)) {
    throw new Error(USAGE);
  }
  if (command !== "get") {
    const assignments = commandAssignments(command, rest);
    if (assignments.length === 0) {
      throw new Error(USAGE);
    }
    updateIssue(number, assignments);
  }
  console.log(JSON.stringify(readIssue(number), nullWhenMissing, 2));
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    issueFields(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

export {
  checkAssignments,
  issueFields,
  namedFields,
  readIssue,
  resolveUpdates,
  showResponse,
  updateIssue,
};
export type { Catalog, IssueState, Update };
