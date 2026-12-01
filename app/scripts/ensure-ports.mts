// `port-pool ensure` for this worktree. port-pool refuses a checkout whose
// allocation predates a change to portNames ("config shape changed"), which
// every checkout hits once when a port is added, so this releases and
// provisions afresh.
import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";

// By its real path: port-pool keys allocations by the exact path string,
// so a checkout reached through a symlink would hold one lease per
// spelling.
const worktree = realpathSync("..");

function portPool(command: string, pipeStderr = false) {
  const result = spawnSync("port-pool", [command, worktree], {
    stdio: ["ignore", "inherit", pipeStderr ? "pipe" : "inherit"],
    encoding: "utf8",
  });
  if (result.error) {
    console.error(
      `[ensure-ports] skipped, port-pool did not run (${result.error.message}). ` +
        "Without it every checkout shares the default dev ports: " +
        "https://github.com/dittofleet/port-pool",
    );
    process.exit(0);
  }
  return result;
}

const first = portPool("ensure", true);
if (first.status === 0 || !first.stderr.includes("config shape changed")) {
  process.stderr.write(first.stderr);
  process.exit(first.status ?? 1);
}

console.error(
  "[ensure-ports] port-pool.config.json names other ports than this " +
    "checkout holds. Releasing them and provisioning afresh.",
);
for (const command of ["release", "ensure"]) {
  const { status } = portPool(command);
  if (status !== 0) process.exit(status ?? 1);
}
