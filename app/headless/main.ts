import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { HARNESSES } from "@shigomori/engine/agentHooks";
import { NUKE_EXIT } from "@shigomori/engine/footprint";
import { CANT_START_EXIT } from "@shigomori/engine/linuxInstall";
import { quit, runHost } from "@host/process/run";
import { log } from "@shared/log";
import { finishPendingNuke } from "@shared/nuke";
import { applyUserShellEnv } from "@shared/shellEnv";
import { takeUpdateEndpointOverrides } from "@shared/updater/endpoints";
import { followAccountDevices, login } from "./account";
import { headlessFacts } from "./facts";
import { finishNuke, nuking, runNuke } from "./nuke";
import { followSharedSettings } from "./sharedSettings";
import * as HeadlessShell from "./shell";

// Kernel-held SQLite lock enforces one host per flavor and releases
// automatically on exit.
function holdInstanceLock(userData: string): boolean {
  const db = new DatabaseSync(join(userData, "host.lock"));
  try {
    db.exec("PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE");
  } catch {
    db.close();
    return false;
  }
  // Keep db referenced until exit so GC doesn't release the lock.
  process.once("exit", () => db.close());
  return true;
}

// Interrupted nuke exits non-zero. Only finishNuke signals completion.
const stopped = () => quit(false, nuking ? 1 : 0);

async function main(): Promise<void> {
  takeUpdateEndpointOverrides();
  // Rebuild shell env for packaged units and clear agent session vars before
  // Effect reads config.
  if (__SM_HEADLESS_PACKAGED__) await applyUserShellEnv();
  for (const harness of HARNESSES) delete process.env[harness.sessionEnv];
  const facts = await headlessFacts();
  if (!holdInstanceLock(facts.userDataPath)) {
    log.error("[host] another host of this build is running on this machine");
    process.exit(nuking ? NUKE_EXIT.running : 1);
  }
  // Finish pending nuke while holding the instance lock and before opening
  // state files.
  const nuked = finishPendingNuke(facts.userDataPath);
  if (nuked !== null) finishNuke(nuked.left);
  process.on("SIGTERM", stopped);
  process.on("SIGINT", stopped);
  await runHost({
    facts,
    shell: HeadlessShell.layer(facts),
    openSpans: new Map(),
    loopback: login,
    follows: followSharedSettings,
    ready: async ({ port, deviceId }) => {
      log.info(`[host] up on 127.0.0.1:${port} as device ${deviceId}`);
      followAccountDevices();
      if (nuking) await runNuke(facts);
    },
    failed: async (failure) => {
      log.error(
        "[host] could not start:",
        failure.store?.report ?? failure.message,
      );
      process.exit(CANT_START_EXIT);
    },
  });
}

void main().catch((error: unknown) => {
  log.error("[host] could not start:", error);
  process.exit(1);
});
