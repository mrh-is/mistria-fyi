import "#scripts/lib/require-pinned-node";
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

import { hasText } from "#lib/utils/has-text.ts";
import { checkAssignments, readIssue, updateIssue } from "#scripts/issue-fields";
import { arrayOf, object, parseJson, string } from "#scripts/lib/check-json";
import type { Check } from "#scripts/lib/check-json";

interface Issue {
  readonly assignees: readonly { readonly login: string }[];
  readonly blockedBy: { readonly nodes: readonly { readonly state: string }[] };
  readonly closedByPullRequestsReferences: readonly { readonly url: string }[];
  readonly labels: readonly { readonly name: string }[];
  readonly state: string;
}

interface PullRequest {
  readonly assignees: readonly { readonly login: string }[];
  readonly body: string;
  readonly closingIssuesReferences: readonly { readonly url: string }[];
  readonly state: string;
}

const assigneesField = arrayOf(object<{ login: string }>({ login: string }));
const links = arrayOf(object<{ url: string }>({ url: string }));

const blocker = object<{ state: string }>({ state: string });

const issueResponse = object<Issue>({
  assignees: assigneesField,
  blockedBy: object<Issue["blockedBy"]>({
    nodes: arrayOf(blocker),
  }),
  closedByPullRequestsReferences: links,
  labels: arrayOf(object<{ name: string }>({ name: string })),
  state: string,
});

const pullRequestResponse = object<PullRequest>({
  assignees: assigneesField,
  body: string,
  closingIssuesReferences: links,
  state: string,
});

const read = (command: string, args: readonly string[]): string =>
  execFileSync(command, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  }).trim();

const run = (command: string, args: readonly string[]): void => {
  execFileSync(command, args, { stdio: "inherit" });
};

const ghJson = <Value>(args: readonly string[], check: Check<Value>): Value =>
  parseJson(read("gh", args), `gh ${args.slice(0, 2).join(" ")}`, check);

const issueView = (number: string): Issue =>
  ghJson(
    [
      "issue",
      "view",
      number,
      "--json",
      "state,assignees,labels,blockedBy,closedByPullRequestsReferences",
    ],
    issueResponse,
  );

interface IssueClaim {
  readonly login: string;
  readonly takeover: boolean;
}

const checkIssue = (number: string, issue: Issue, { takeover, login }: IssueClaim): void => {
  if (
    issue.state !== "OPEN" ||
    issue.blockedBy.nodes.some(({ state }) => state === "OPEN") ||
    issue.labels.some(({ name }) => name === "needs decision")
  ) {
    throw new Error("Issue is closed, blocked, or awaiting a decision.");
  }
  if (!takeover) {
    const { fields, status } = readIssue(number);
    if (
      issue.assignees.some((assignee) => assignee.login !== login) ||
      status === "In progress" ||
      status === "In review" ||
      hasText(fields.Agent)
    ) {
      throw new Error(
        "Issue already has an owner or active status. Coordinate with the human owner.",
      );
    }
    for (const { url } of issue.closedByPullRequestsReferences) {
      if (read("gh", ["pr", "view", url, "--json", "state", "--jq", ".state"]) === "OPEN") {
        throw new Error(
          `Issue already has an open implementation PR (${url}). Coordinate with its owner.`,
        );
      }
    }
  }
};

/** The `gh issue edit` or `gh pr edit` arguments that make `login` the only assignee. */
const reassign = (assignees: readonly Readonly<{ login: string }>[], login: string): string[] => [
  "--add-assignee",
  login,
  ...assignees.flatMap((assignee) =>
    assignee.login === login ? [] : ["--remove-assignee", assignee.login],
  ),
];

const verifyClaim = (number: string, login: string, agent: string): void => {
  const { assignees } = issueView(number);
  const { fields, status } = readIssue(number);
  if (
    assignees.length !== 1 ||
    assignees[0]?.login !== login ||
    status !== "In progress" ||
    (fields.Agent ?? "").toLowerCase() !== (agent === "human" ? "" : agent)
  ) {
    throw new Error(`Issue #${number} claim could not be verified. Check its current state.`);
  }
};

interface IssueAssignment extends IssueClaim {
  readonly agent: string;
}

const claimIssue = (number: string, { login, agent, takeover }: IssueAssignment): void => {
  const issue = issueView(number);
  checkIssue(number, issue, { login, takeover });
  run("gh", ["issue", "edit", number, ...reassign(issue.assignees, login)]);
  try {
    updateIssue(number, ["status=In progress", `agent=${agent === "human" ? "-" : agent}`]);
  } catch (error) {
    throw new Error(
      `Issue #${number} is assigned to ${login}, but its status & Agent weren't set (${error instanceof Error ? error.message : String(error)}). Run: pnpm run issue-fields claim ${number} ${agent}`,
      { cause: error },
    );
  }
  verifyClaim(number, login, agent);
  console.log(`Claimed #${number} for ${login} (${agent}).`);
};

const checkCurrent = (): void => {
  const root = realpathSync(read("git", ["rev-parse", "--show-toplevel"]));
  const primary = realpathSync(
    read("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"]),
  );
  if (
    realpathSync(process.cwd()) !== root ||
    primary === realpathSync(read("git", ["rev-parse", "--absolute-git-dir"]))
  ) {
    throw new Error("Run this mode from the root of a dedicated linked worktree.");
  }
  if (read("git", ["status", "--porcelain"])) {
    throw new Error("The worktree has local changes. Resolve them before starting work.");
  }
};

const nodeScript = (name: string, args: readonly string[] = []): void => {
  run(process.execPath, [fileURLToPath(new URL(name, import.meta.url)), ...args]);
};

const linkedIssue = (pr: PullRequest, repositoryUrl: string): string | undefined => {
  const issues = new Set<string>();
  for (const { url } of pr.closingIssuesReferences) {
    if (url.startsWith(`${repositoryUrl}/issues/`)) {
      issues.add(url.slice(`${repositoryUrl}/issues/`.length));
    }
  }
  for (const match of pr.body.matchAll(/^\s*(?:Closes|Refs) #(?<issue>[1-9]\d*)\s*$/gimu)) {
    if (match[1]) {
      issues.add(match[1]);
    }
  }
  if (issues.size > 1) {
    throw new Error("PR references multiple issues. Coordinate the issue handoff with the owner.");
  }
  return [...issues][0];
};

const setupExisting = (): void => {
  checkCurrent();
  const branch = read("git", ["branch", "--show-current"]);
  if (!branch || branch === "main") {
    throw new Error("Create or select a task branch in this worktree first.");
  }
  nodeScript("setup-worktree.ts");
};

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

const isSlugOrCurrent = (value: string): boolean => SLUG.test(value) || value === "--current";

/** Sets up this worktree for `--current`, or creates one with the given name. */
const setUpWorktree = (target: string, name = target): void => {
  if (target === "--current") {
    setupExisting();
  } else {
    nodeScript("new-worktree.ts", [name]);
  }
};

/** The signed-in GitHub login, after checking that it's the intended owner's. */
const verifyLogin = (owner: string | undefined): string => {
  let login: string;
  try {
    login = read("gh", ["api", "user", "--jq", ".login"]);
  } catch {
    throw new Error("Could not verify the GitHub login. Ask a human to check GitHub access.");
  }
  if (!login || (hasText(owner) && login.toLowerCase() !== owner.toLowerCase())) {
    throw new Error(
      "GitHub login does not match the intended owner. Confirm the account with a human.",
    );
  }
  return login;
};

const readPullRequest = (target: string): PullRequest => {
  const pr = ghJson(
    ["pr", "view", target, "--json", "state,body,assignees,closingIssuesReferences"],
    pullRequestResponse,
  );
  if (pr.state !== "OPEN") {
    throw new Error("Takeover requires an open PR.");
  }
  return pr;
};

/** The PR's linked issue, if it's open & this login may take it over. */
const claimableIssue = (
  pr: PullRequest,
  repositoryUrl: string,
  login: string,
): string | undefined => {
  const issue = linkedIssue(pr, repositoryUrl);
  if (!hasText(issue)) {
    console.warn(
      "No linked issue found. Check issue ownership manually if this PR implements one.",
    );
    return undefined;
  }
  const linked = issueView(issue);
  if (linked.state !== "OPEN") {
    return undefined;
  }
  checkIssue(issue, linked, { login, takeover: true });
  return issue;
};

const assignPullRequest = (target: string, pr: PullRequest, login: string): void => {
  run("gh", ["pr", "edit", target, ...reassign(pr.assignees, login)]);
  const { assignees } = ghJson(
    ["pr", "view", target, "--json", "assignees"],
    object<Pick<PullRequest, "assignees">>({ assignees: assigneesField }),
  );
  if (assignees.length !== 1 || assignees[0]?.login !== login) {
    throw new Error(`PR #${target} handoff could not be verified. Check its current assignees.`);
  }
};

interface Claimant {
  readonly agent: string;
  readonly login: string;
}

const takeOver = (target: string, { agent, login }: Claimant, repositoryUrl: string): void => {
  checkCurrent();
  const pr = readPullRequest(target);
  const issue = claimableIssue(pr, repositoryUrl, login);
  run("gh", ["pr", "checkout", target]);
  nodeScript("setup-worktree.ts");
  if (hasText(issue)) {
    claimIssue(issue, { agent, login, takeover: true });
  }
  assignPullRequest(target, pr, login);
  console.log(`PR #${target} ready for ${login} (${agent}).`);
};

const startIssue = (target: string, detail: string, { agent, login }: Claimant): void => {
  checkIssue(target, issueView(target), { login, takeover: false });
  setUpWorktree(detail, `${target}-${detail}`);
  claimIssue(target, { agent, login, takeover: false });
};

type Args = readonly string[];

/** Whether the arguments after `task` name an issue or PR, where to work on it, & an agent. */
const isClaim = ([mode, target = "", detail = "", agent = "", , ...extra]: Args): boolean =>
  ((mode === "issue" && isSlugOrCurrent(detail)) ||
    (mode === "takeover" && detail === "--current")) &&
  /^[1-9]\d*$/u.test(target) &&
  /^[a-z][a-z0-9-]*$/u.test(agent) &&
  extra.length === 0;

const startClaim = ([mode, target = "", detail = "", agent = "", owner]: Args): void => {
  const login = verifyLogin(owner);
  const repositoryUrl = read("gh", ["repo", "view", "--json", "url", "--jq", ".url"]);
  if (agent !== "human") {
    checkAssignments([`agent=${agent}`]);
  }
  if (mode === "issue") {
    startIssue(target, detail, { agent, login });
  } else {
    takeOver(target, { agent, login }, repositoryUrl);
  }
};

const startWork = (args: Args): void => {
  const [mode, target = ""] = args;
  if (mode === "task" && args.length === 2 && isSlugOrCurrent(target)) {
    setUpWorktree(target);
  } else if (isClaim(args)) {
    startClaim(args);
  } else {
    throw new Error(
      "Usage: start-work task <slug|--current> | issue <number> <slug|--current> <agent|human> [owner] | takeover <PR> --current <agent|human> [owner]",
    );
  }
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    startWork(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

export { startWork };
