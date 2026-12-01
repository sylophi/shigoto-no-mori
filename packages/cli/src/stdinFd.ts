// Workaround for Bun: process.stdin dups fd 0 onto the lowest free fd when
// first read, which can collide with recently closed child pipe fds and cause
// EBADF or hung reads. Reserve a low fd at startup and free it right before
// attaching stdin so the dup claims it.
import { closeSync, openSync } from "node:fs";

let held: number | null = null;
let attached = false;

export const holdStdinFd = () => {
  if (process.stdin.isTTY !== true) return;
  held = openSync("/dev/null", "r");
};

const nothing = () => {};

// Free the reserved fd and trigger Bun's dup in one synchronous step.
export const attachStdin = () => {
  if (held === null) return;
  closeSync(held);
  held = null;
  attached = true;
  process.stdin.on("readable", nothing);
  process.stdin.removeListener("readable", nothing);
  process.stdin.pause();
};

// Destroy Bun's dup reader before handing over the TTY so an interactive child
// taking the foreground does not trigger EIO.
export const releaseStdin = () => {
  if (!attached) return;
  attached = false;
  process.stdin.destroy();
};
