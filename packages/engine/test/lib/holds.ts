// Windows modes deny the owner nothing, so there entries deny everyone in the
// ACL. Each answers its release.
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync, existsSync, statSync } from "node:fs";
import * as Effect from "effect/Effect";
import { onTestFinished } from "vitest";
import { Holders } from "../../src/Holders.ts";

const deny = (at: string, ...rights: ReadonlyArray<string>) => {
  for (const right of rights) {
    execFileSync("icacls", [at, "/deny", `*S-1-1-0:${right}`]);
  }
  return () => {
    execFileSync("icacls", [at, "/remove:d", "*S-1-1-0"]);
  };
};

const chmod = (at: string, mode: number) => {
  const was = statSync(at).mode & 0o777;
  chmodSync(at, mode);
  return () => chmodSync(at, was);
};

export const unreadable = (file: string): (() => void) =>
  process.platform === "win32" ? deny(file, "(R)") : chmod(file, 0o000);

// Windows lets a file's own right to be deleted stand in for its folder's, so
// the files' is denied too.
export const readOnly = (folder: string): (() => void) =>
  process.platform === "win32"
    ? deny(folder, "(WD,AD,DC)", "(OI)(CI)(IO)(DE)")
    : chmod(folder, 0o555);

// A path through it still leads.
export const unlistable = (folder: string): (() => void) =>
  process.platform === "win32" ? deny(folder, "(RD)") : chmod(folder, 0o311);

// `settle` ends it before the sandbox goes, as Windows deletes no folder a
// process works in.
export const heldIn = (dir: string) => {
  const held = spawn(process.execPath, ["-e", "setInterval(() => {}, 1e9)"], {
    cwd: dir,
    stdio: "ignore",
  });
  onTestFinished(() => {
    held.kill();
  });
  const end = async () => {
    const exited = once(held, "exit");
    held.kill();
    await exited;
  };
  const told: Array<{ owner: object; filesThere: boolean }> = [];
  const holders = Holders.of({
    release: (owner) =>
      Effect.promise(async () => {
        told.push({ owner, filesThere: existsSync(dir) });
        await end();
      }),
  });
  const settle = async () => {
    const alive = held.exitCode === null && held.signalCode === null;
    if (alive) await end();
    return alive;
  };
  return { holders, told, settle };
};
