import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { insideTheRoot } from "@shigomori/ui/styles/insideTheRoot.ts";
import { woff2Only } from "@shigomori/ui/styles/woff2Only.ts";
import { normalizePath, type UserConfig } from "vite";
import { dedupe } from "./vite.dedupe";
import { materialIcons } from "./vite.materialIcons";
import { reactCompiler } from "./vite.reactCompiler";

const appRoot = dirname(fileURLToPath(import.meta.url));

export const rendererTreeAliases = {
  "@": resolve(appRoot, "renderer"),
  "@shared": resolve(appRoot, "shared"),
};

export function rendererTreeConfig(opts: {
  root: string;
  entry: string;
}): UserConfig {
  // Globs require forward slashes on Windows.
  const fromRoot = (path: string) =>
    normalizePath(relative(opts.root, resolve(appRoot, path)));
  return {
    root: opts.root,
    publicDir: resolve(appRoot, "web/public"),
    resolve: { dedupe, alias: rendererTreeAliases },
    // Prebundling contracts duplicates Effect Schema and breaks decoding. Scan
    // ui and contracts source so their CJS deps are prebundled before load.
    optimizeDeps: {
      entries: [
        opts.entry,
        fromRoot("../packages/ui/src/**/*.{ts,tsx}"),
        fromRoot("../packages/contracts/src/**/*.ts"),
      ],
      exclude: ["@shigomori/contracts"],
      // Worker import isn't reached by dep scan and causes a mid-load reload if
      // omitted.
      include: ["@pierre/diffs/worker"],
    },
    css: { postcss: { plugins: [insideTheRoot(), woff2Only()] } },
    plugins: [tailwindcss(), react(), reactCompiler(), materialIcons()],
  };
}
