import { execFileSync } from "node:child_process";

const COMMIT_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/u;
const COMMIT_PATTERN = /^[0-9a-f]{40}$/iu;
const SHORT_COMMIT_LENGTH = 8;

const formatAppVersion = (commitDate: string, commit: string): string => {
  const normalizedDate = commitDate.trim();
  const normalizedCommit = commit.trim();

  if (!COMMIT_DATE_PATTERN.test(normalizedDate) || !COMMIT_PATTERN.test(normalizedCommit)) {
    throw new Error("Invalid Git metadata for the application version");
  }

  return `${normalizedDate.replaceAll("-", ".")} (${normalizedCommit.slice(0, SHORT_COMMIT_LENGTH)})`;
};

const readGit = (args: readonly string[]): string =>
  execFileSync("git", args, { encoding: "utf8" });

const getAppVersion = (
  environment: string | undefined = process.env.NODE_ENV,
  readGitValue: (args: readonly string[]) => string = readGit,
): string => {
  if (environment !== "production") {
    return "dev";
  }

  const commitDate = readGitValue(["show", "-s", "--format=%cs", "HEAD"]);
  const commit = readGitValue(["rev-parse", "HEAD"]);

  return formatAppVersion(commitDate, commit);
};

export { formatAppVersion, getAppVersion };
