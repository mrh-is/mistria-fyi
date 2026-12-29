import { arrayOf, nullable, object, optional, string } from "#scripts/lib/check-json";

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

export { catalogResponse, issueIdResponse, showResponse };
export type { Catalog, Option, ShownIssue };
