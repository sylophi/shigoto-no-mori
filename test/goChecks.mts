import { spawn } from "node:child_process";
import { isolateGit } from "./gitIsolation.ts";
import { ownTestTemp } from "./testTemp.mts";

ownTestTemp("go");
isolateGit();

// Mutagen's macOS watcher triggers deprecation warnings.
const env = { ...process.env, CGO_CFLAGS: "-Wno-deprecated-declarations" };
const modules = ["file-sync", "nativefs", "cli-launcher"] as const;

const results = await Promise.all(
  modules.map(
    (module) =>
      new Promise<{
        readonly status: number;
        readonly output: string;
      }>((resolve, reject) => {
        const child = spawn("go", ["test", "-C", module, "-vet=all", "./..."], {
          env,
          stdio: ["ignore", "pipe", "pipe"],
        });
        let output = "";
        child.stdout.on("data", (chunk: Buffer) => {
          output += chunk.toString("utf8");
        });
        child.stderr.on("data", (chunk: Buffer) => {
          output += chunk.toString("utf8");
        });
        child.on("error", reject);
        child.on("close", (code) => {
          resolve({ status: code ?? 1, output });
        });
      }),
  ),
);

for (const { status, output } of results) {
  if (output.length > 0) process.stdout.write(output);
  if (status !== 0 && process.exitCode === undefined) {
    process.exitCode = status;
  }
}
