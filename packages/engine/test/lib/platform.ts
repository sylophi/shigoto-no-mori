import type { TestContext } from "vitest";

// Windows reads the home folder from USERPROFILE.
export const homeEnv = (dir: string) => ({ HOME: dir, USERPROFILE: dir });

// v2 never ran on Windows, and the move asks lsof, which Windows lacks, what
// runs in a worktree.
export const whereV2Ran = ({ skip }: TestContext) =>
  skip(process.platform === "win32", "v2 never ran on Windows");
