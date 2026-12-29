import { spawn } from "node:child_process";

type OpAgentRead = (reference: string) => Promise<string>;

const R2_UPLOAD_REFERENCES = {
  CLOUDFLARE_ACCOUNT_ID: "op://Agent secrets/Mistria R2 upload token/account id",
  R2_UPLOAD_TOKEN: "op://Agent secrets/Mistria R2 upload token/credential",
} as const;

const readOpSecret = async (reference: string): Promise<string> => {
  const { promise, reject, resolve } = Promise.withResolvers<string>();
  const child = spawn("op-agent", ["read", reference], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    stdout += chunk;
  });
  child.stderr.on("data", (chunk: string) => {
    stderr += chunk;
  });
  child.on("error", (error) => {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      reject(new Error("op-agent is not installed; see docs/machine-setup.md."));
    } else {
      reject(error);
    }
  });
  child.on("close", (code) => {
    if (code === 0) {
      resolve(stdout.trimEnd());
    } else {
      reject(new Error(stderr.trim() || "op-agent could not read the requested secret."));
    }
  });
  return promise;
};

const loadOpSecrets = async (
  values: Readonly<Record<string, string>>,
  env: NodeJS.ProcessEnv = process.env,
  read: OpAgentRead = readOpSecret,
): Promise<void> => {
  await Promise.all(
    Object.entries(values).map(async ([name, reference]) => {
      // oxlint-disable-next-line typescript/prefer-nullish-coalescing -- Empty shell values are unset in this project.
      env[name] ||= await read(reference);
    }),
  );
};

export { loadOpSecrets, R2_UPLOAD_REFERENCES, readOpSecret };
export type { OpAgentRead };
