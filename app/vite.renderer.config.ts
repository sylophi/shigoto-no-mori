import { defineConfig, mergeConfig } from "vite";
import { buildInfoDefine } from "./vite.buildInfo";
import { reactGrabBuild } from "./vite.reactGrab";
import { rendererTreeConfig } from "./vite.rendererTree";
import { rendererDevServerPort } from "./scripts/lib/portsEnvFile.mts";

export default defineConfig(({ mode }) => {
  const envPort = rendererDevServerPort();
  const port = envPort ? Number(envPort) : undefined;

  return mergeConfig(
    // Scope dep scan to index.html so it skips LICENSES.chromium.html in
    // packaged out/.
    rendererTreeConfig({ root: __dirname, entry: "index.html" }),
    {
      // Window loads over a custom scheme proxied to Vite, so pin HMR websocket
      // unconditionally.
      server: {
        ...(port ? { port, strictPort: true } : {}),
        ws: { host: "localhost", protocol: "ws" },
      },
      define: buildInfoDefine(mode),
      build: reactGrabBuild,
    },
  );
});
