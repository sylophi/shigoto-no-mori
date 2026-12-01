// One dev window as a device of its own, for weblab (lab/devices.md):
//   pnpm device <profile> [--fresh] [--clone-login]
// A window launched while the primary's vite server answers is a peer.
import { spawn, spawnSync } from "node:child_process";
import { join } from "node:path";
import { errorMessageOf } from "@shigomori/contracts/errors";
import { byFamily } from "@shigomori/engine/platform";
import { descendantsIn } from "@shigomori/engine/processTable/descendants";
import { appRoot } from "./lib/appRoot.mts";
import { parsePositionalDevProfile } from "./lib/devProfile.mts";
import { pnpm } from "./lib/pnpm.mts";
import { rendererDevServerAnswers } from "./lib/portsEnvFile.mts";

const forwarded = byFamily({
  posix: ["SIGINT", "SIGTERM"] as const,
  windows: [],
});

// pnpm does not forward a signal to its children.
function signalPidTree(root: number, signal: NodeJS.Signals): void {
  const table =
    spawnSync("ps", ["-A", "-o", "pid=,ppid="], {
      encoding: "utf8",
    }).stdout ?? "";
  for (const pid of [root, ...descendantsIn(table, root)]) {
    try {
      process.kill(pid, signal);
    } catch {
      // Already gone.
    }
  }
}

const USAGE = "usage: pnpm device <profile> [--fresh] [--clone-login]";

const argv = process.argv.slice(2);
let profileName: string;
try {
  profileName = parsePositionalDevProfile(argv).profile.name;
} catch (error) {
  console.error(`[device] ${errorMessageOf(error)}\n${USAGE}`);
  process.exit(1);
}

const debugPort = process.env.SHIGOMORI_DEBUG_PORT;

// The probe reads the renderer's port from .env.ports, which an older
// checkout may not hold yet.
spawnSync(process.execPath, [join(appRoot, "scripts", "ensure-ports.mts")], {
  cwd: appRoot,
  stdio: "inherit",
});

const asPeer = await rendererDevServerAnswers();
console.log(
  `[device] ${profileName} as the ${asPeer ? "peer" : "primary"}` +
    (debugPort ? `, debugging port ${debugPort}` : ""),
);
if (asPeer) {
  // Same process: dev-peer reads these arguments.
  await import("./dev-peer.mts");
} else {
  // `pnpm start` is a shell chain, which passes no signal on.
  const start = pnpm(["start", "--profile", ...argv]);
  const child = spawn(start.command, start.args, {
    cwd: appRoot,
    stdio: "inherit",
    shell: start.shell,
  });
  for (const signal of forwarded) {
    process.on(signal, () => {
      if (child.pid !== undefined) signalPidTree(child.pid, signal);
    });
  }
  child.on("error", (error) => {
    console.error(`[device] failed to launch the primary: ${error}`);
    process.exit(1);
  });
  child.on("exit", (code, signal) => {
    const stopped = signal === "SIGINT" || signal === "SIGTERM";
    process.exit(stopped ? 0 : (code ?? 1));
  });
}
