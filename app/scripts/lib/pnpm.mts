// On Windows pnpm is a batch file, which only cmd starts.
import { startable } from "@shigomori/engine/batchFiles";
import { byFamily } from "@shigomori/engine/platform";

export const pnpm = (args: ReadonlyArray<string>) =>
  startable(byFamily({ posix: "pnpm", windows: "pnpm.cmd" }), args);
