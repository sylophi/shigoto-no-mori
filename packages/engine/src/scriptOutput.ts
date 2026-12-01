import { join } from "node:path";

export const scriptOutputDir = (dataDir: string, worktreeId: string) =>
  join(dataDir, "script-output", worktreeId);

export const scriptOutputPath = (
  dataDir: string,
  worktreeId: string,
  script: string,
) => join(scriptOutputDir(dataDir, worktreeId), `${script}.log`);
