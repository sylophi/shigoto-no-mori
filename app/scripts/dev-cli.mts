// The terminal binary takes a copy of the filesystem helper, so it builds
// once that is in.
import { spawn } from "node:child_process";
import { join } from "node:path";
import { appRoot } from "./lib/appRoot.mts";

function build(script: string, ...args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn("node", [join(appRoot, "scripts", script), ...args], {
      cwd: appRoot,
      stdio: "inherit",
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${script} exited with code ${code}`));
    });
  });
}

await Promise.all([
  build("build-go.mts", "nativefs").then(() => build("build-cli.mts", "--dev")),
  build("build-go.mts", "file-sync"),
]);
