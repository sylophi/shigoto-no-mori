#!/usr/bin/env node
// node-pty's install scripts, which this repo disables, as a postinstall.
// Mac tarballs carry spawn-helper without the executable bit, and every
// PTY spawn then fails with "posix_spawnp failed". It is restored for
// every prebuild, since a package built for the other Mac architecture
// ships that one's helper. Linux has no prebuild, so the Node-API addon
// is compiled.

import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, readdir, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import {
  NODE_PTY_BUILT_ADDON,
  NODE_PTY_CONPTY_ADDON,
  NODE_PTY_PACKAGE,
  NODE_PTY_PREBUILDS,
  NODE_PTY_SPAWN_HELPER,
  nodePtyPrebuildDir,
} from "../shared/packaging/nodePty.mts";

const ROOT = resolve(import.meta.dirname, "..");

async function makeExecutable(dir: string): Promise<boolean> {
  const helper = join(ROOT, dir, NODE_PTY_SPAWN_HELPER);
  const info = await stat(helper).catch(() => null);
  if (!info) return false;
  if (!(info.mode & 0o111)) {
    await chmod(helper, info.mode | 0o755);
    console.log(
      `[prepare-node-pty] made ${dir}/${NODE_PTY_SPAWN_HELPER} executable`,
    );
  }
  return true;
}

if (process.platform === "darwin") {
  const prebuilds = join(ROOT, NODE_PTY_PREBUILDS);
  const dirs = await readdir(prebuilds).catch(() => []);
  await Promise.all(
    dirs.map((dir) => makeExecutable(join(NODE_PTY_PREBUILDS, dir))),
  );
  const host = nodePtyPrebuildDir(process.platform, process.arch);
  if (!(await makeExecutable(host))) {
    console.error(
      `[prepare-node-pty] no node-pty prebuild for this machine at ${host}; the script console cannot start processes`,
    );
    process.exit(1);
  }
} else if (process.platform === "linux") {
  if (!existsSync(join(ROOT, NODE_PTY_BUILT_ADDON))) {
    const nodeDir = dirname(dirname(process.execPath));
    const headers = existsSync(join(nodeDir, "include", "node", "node_api.h"))
      ? [`--nodedir=${nodeDir}`]
      : [];
    // node-gyp talks at length whatever its log level.
    try {
      execFileSync(
        join(ROOT, "node_modules", ".bin", "node-gyp"),
        ["rebuild", ...headers],
        { cwd: join(ROOT, NODE_PTY_PACKAGE), stdio: "pipe" },
      );
    } catch (error) {
      const { stdout, stderr } = error as { stdout?: Buffer; stderr?: Buffer };
      process.stderr.write(`${stdout ?? ""}${stderr ?? ""}`);
      console.error(
        "[prepare-node-pty] could not build node-pty's addon (it needs python3, make and a C++ compiler)",
      );
      process.exit(1);
    }
    console.log(`[prepare-node-pty] built ${NODE_PTY_BUILT_ADDON}`);
  }
} else if (process.platform === "win32") {
  const host = nodePtyPrebuildDir(process.platform, process.arch);
  if (!existsSync(join(ROOT, host, NODE_PTY_CONPTY_ADDON))) {
    console.error(
      `[prepare-node-pty] no node-pty prebuild for this machine at ${host}; the script console cannot start processes`,
    );
    process.exit(1);
  }
} else {
  console.warn(
    `[prepare-node-pty] node-pty has nothing for ${process.platform}; the script console cannot start processes`,
  );
}
