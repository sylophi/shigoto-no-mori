// The tests build the binary and run it, so each file runs alone with a longer
// timeout.
import { defineConfig } from "vitest/config";
import { isolateGit } from "../../test/gitIsolation.ts";
import { ownTestTemp } from "../../test/testTemp.mts";

// Before any test's process forks, so none inherits a way into this repository
// and every one leaves its temp files in the run's folder.
isolateGit();
ownTestTemp("cli");

export default defineConfig({
  test: {
    setupFiles: ["../../test/testProcesses.setup.mts"],
    pool: "forks",
    fileParallelism: false,
    testTimeout: 30_000,
    fsModuleCache: true,
  },
});
