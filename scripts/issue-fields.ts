// Reads & writes an issue's status, type, & custom fields (Agent, Area, ...) through `gh api graphql`.
// `gh issue edit` can't set these yet. Delete this script once it can.

import "#scripts/lib/require-pinned-node";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

import { hasText } from "#lib/utils/has-text.ts";
import type { Catalog, ShownIssue } from "#scripts/issue-fields/catalog";
import { catalogResponse, issueIdResponse, showResponse } from "#scripts/issue-fields/catalog";
import type { Update } from "#scripts/issue-fields/resolve-updates";
import { USAGE, resolveUpdates } from "#scripts/issue-fields/resolve-updates";
import { anything, object, parseJson } from "#scripts/lib/check-json";

const graphql = (
  query: string,
  variables: Readonly<Record<string, number | string>> = {},
): unknown => {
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

const loadCatalog = (repo: Readonly<{ name: string; owner: string }>): Catalog => {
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

const issueId = (repo: Readonly<{ name: string; owner: string }>, number: string): string => {
  const response = graphql(
    "query($owner:String!,$name:String!,$issue:Int!){repository(owner:$owner,name:$name){issue(number:$issue){id}}}",
    { issue: Number(number), name: repo.name, owner: repo.owner },
  );
  return issueIdResponse(response, "GitHub response.data").repository.issue.id;
};

const apply = (id: string, updates: readonly Update[]): void => {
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
  readonly fields: Readonly<Partial<Record<string, string>>>;
  readonly status: string | undefined;
  readonly type: string | undefined;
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
const checkAssignments = (assignments: readonly string[]): void => {
  resolveUpdates(assignments, loadCatalog(repository()));
};

const updateIssue = (number: string, assignments: readonly string[]): void => {
  const repo = repository();
  const updates = resolveUpdates(assignments, loadCatalog(repo));
  apply(issueId(repo, number), updates);
};

/** The `name=value` pairs a command sets, or none when its arguments are wrong. */
const commandAssignments = (command: string, rest: readonly string[]): readonly string[] => {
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

const issueFields = (args: readonly string[]): void => {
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
export { checkAssignments, issueFields, namedFields, readIssue, updateIssue };
export type { IssueState };
