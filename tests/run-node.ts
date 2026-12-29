import { spawn } from "node:child_process";
import type { SpawnOptions } from "node:child_process";
import { once } from "node:events";
import { text } from "node:stream/consumers";

/** Runs this process's Node with `args` & returns what it printed. A failed run throws. */
export const runNode = async (
  args: string[],
  options: Pick<SpawnOptions, "cwd" | "env"> = {},
): Promise<string> => {
  const child = spawn(process.execPath, args, { ...options, stdio: ["ignore", "pipe", "pipe"] });
  const [output, errors] = await Promise.all([
    text(child.stdout),
    text(child.stderr),
    once(child, "close"),
  ]);
  if (child.exitCode !== 0) {
    throw new Error(`node ${args.join(" ")} exited with ${String(child.exitCode)}:\n${errors}`);
  }
  return output;
};
