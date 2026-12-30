import { spawn } from "node:child_process";

import { arrayOf, number, object, parseJson, string } from "#scripts/lib/check-json";

interface CommandExecution {
  readonly acceptedExitCodes?: readonly number[];
  readonly input?: string;
}

type CommandRunner = (
  command: string,
  args: readonly string[],
  execution?: CommandExecution,
) => Promise<string>;

interface IssueSummary {
  readonly body: string;
  readonly number: number;
}

const issueSummaries = arrayOf(object<IssueSummary>({ body: string, number }));

const defaultCommandRunner: CommandRunner = async (
  command,
  args,
  { acceptedExitCodes = [0], input } = {},
) => {
  const { promise, reject, resolve } = Promise.withResolvers<string>();
  const child = spawn(command, args, { stdio: ["pipe", "pipe", "inherit"] });
  let output = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    output += chunk;
  });
  child.on("error", reject);
  child.on("close", (code) => {
    if (code !== null && acceptedExitCodes.includes(code)) {
      resolve(output);
    } else {
      reject(new Error(`${command} exited with status ${code}`));
    }
  });
  child.stdin.end(input);
  return promise;
};

// GitHub search drops the marker's comment punctuation and matches its words anywhere, so the
// query only narrows candidates; the exact marker in the body is what identifies a report issue.
const findMarkedIssue = async (
  run: CommandRunner,
  { marker, title, type }: Readonly<{ marker: string; title: string; type: string }>,
): Promise<IssueSummary | undefined> => {
  const output = await run("gh", [
    "issue",
    "list",
    "--state",
    "open",
    "--type",
    type,
    "--search",
    `"${title}" in:title`,
    "--json",
    "number,body",
  ]);
  const issues = parseJson(output, "gh issue list", issueSummaries);
  return issues.find((issue) => issue.body.includes(marker));
};

export { defaultCommandRunner, findMarkedIssue };
export type { CommandRunner, IssueSummary };
