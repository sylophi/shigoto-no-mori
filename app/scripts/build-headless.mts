// `--dev` builds the one `pnpm headless` runs from the checkout.
import { readFile } from "node:fs/promises";
import { builtinModules } from "node:module";
import { join } from "node:path";
import { build } from "vite";
import { appRoot } from "./lib/appRoot.mts";

const packaged = !process.argv.includes("--dev");
const { version } = JSON.parse(
  await readFile(join(appRoot, "package.json"), "utf8"),
) as { version: string };

// Loaded as forge loads it, which Vite warns of on every build.
process.env["VITE_CONFIG_NATIVE_IGNORE_WARNING"] = "true";
await build({
  configFile: join(appRoot, "vite.node.config.ts"),
  root: appRoot,
  mode: packaged ? "production" : "development",
  logLevel: "warn",
  define: {
    __SM_HEADLESS_PACKAGED__: JSON.stringify(packaged),
    __SM_APP_VERSION__: JSON.stringify(version),
  },
  resolve: {
    conditions: ["node"],
    mainFields: ["module", "jsnext:main", "jsnext"],
  },
  build: {
    outDir: join(appRoot, "dist-headless"),
    emptyOutDir: true,
    copyPublicDir: false,
    minify: packaged,
    lib: {
      entry: join(appRoot, "headless", "main.ts"),
      formats: ["cjs"],
      fileName: () => "host.cjs",
    },
    rollupOptions: { external: [...builtinModules] },
  },
});
console.log(`built ${join(appRoot, "dist-headless", "host.cjs")}`);
