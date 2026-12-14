// The tests spawn real processes, so each file gets its own (EFFECT.md section
// 9), and tests that run git on real repos need more than vitest's default
// timeout.
import { defineConfig } from "vitest/config";
import { isolateGit } from "../../test/gitIsolation.ts";
import { ownTestTemp } from "../../test/testTemp.mts";

// Before any test's process forks, so none inherits a way into this repository.
isolateGit();
ownTestTemp("engine");

export default defineConfig({
  test: {
    setupFiles: ["../../test/testProcesses.setup.mts"],
    globalSetup: ["./test/lib/nativefs.ts"],
    pool: "forks",
    testTimeout: 30_000,
    fsModuleCache: true,
  },
});
