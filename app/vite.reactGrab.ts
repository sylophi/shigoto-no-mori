// Keeps component names and repo-relative sourcemaps (without sources) for
// React Grab.
import { dirname, relative, resolve } from "node:path";
import type { BuildEnvironmentOptions } from "vite";

const repoRoot = resolve(__dirname, "..");

export const reactGrabBuild = {
  sourcemap: true,
  rolldownOptions: {
    output: {
      keepNames: true,
      sourcemapExcludeSources: true,
      sourcemapPathTransform: (source, sourcemapPath) =>
        relative(repoRoot, resolve(dirname(sourcemapPath), source)),
    },
  },
} satisfies BuildEnvironmentOptions;
