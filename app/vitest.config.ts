import { join } from "node:path";
import { defineConfig } from "vitest/config";
import { isolateGit } from "../test/gitIsolation.ts";
import { ownTestTemp } from "../test/testTemp.mts";
import { dedupe } from "./vite.dedupe.ts";

isolateGit();
ownTestTemp("app");

const dir = (name: string) => join(import.meta.dirname, name);

export default defineConfig({
  resolve: {
    dedupe,
    alias: {
      "@shared": dir("shared"),
      "@host": dir("host"),
      "@": dir("renderer"),
    },
  },
  test: {
    include: ["test/*.mts"],
    setupFiles: ["../test/testProcesses.setup.mts", "test/lib/hostSetup.mts"],
    // Tests spawn real binaries and bind fixed ports, so isolate one file per
    // fork.
    pool: "forks",
    fileParallelism: false,
    // Cold Go builds and full mirror cycles can take minutes.
    testTimeout: 5 * 60_000,
    hookTimeout: 5 * 60_000,
    fsModuleCache: true,
  },
});
