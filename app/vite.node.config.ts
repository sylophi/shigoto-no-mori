import { resolve } from "node:path";
import { defineConfig } from "vite";
import { ACCOUNT_ENV_KEYS } from "@shigomori/contracts/accountServiceConfig";
import { buildFlavor } from "./shared/packaging/buildFlavor.mts";
import { macSigningIdentity } from "./shared/packaging/macSigning.mts";

// Packaged apps launched from Finder don't inherit shell env, so bake public
// account config at build time.
function bakedAccountEnv(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of ACCOUNT_ENV_KEYS) {
    const value = process.env[key];
    if (value !== undefined) out[key] = value;
  }
  return out;
}

export default defineConfig({
  resolve: {
    alias: {
      "@shared": resolve(__dirname, "shared"),
      "@host": resolve(__dirname, "host"),
    },
  },
  define: {
    __SM_ACCOUNT_BAKED_ENV__: JSON.stringify(bakedAccountEnv()),
    __SM_PACKAGED_FLAVOR__: JSON.stringify(buildFlavor(process.env)),
    // Must match forge.config.ts to gate macOS keychain access in main.
    __SM_SIGNED_MAC_BUILD__: JSON.stringify(
      macSigningIdentity(process.env) !== null,
    ),
  },
  build: {
    rollupOptions: {
      // node-pty loads native files by path. Forge omits node:sqlite on Node
      // 22, so mark all node: imports external.
      external: ["node-pty", /^node:/],
    },
  },
});
