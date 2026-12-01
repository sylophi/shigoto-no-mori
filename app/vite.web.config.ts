import { resolve } from "node:path";
import {
  defineConfig,
  mergeConfig,
  type HtmlTagDescriptor,
  type Plugin,
} from "vite";
import { buildInfoDefine } from "./vite.buildInfo";
import { reactGrabBuild } from "./vite.reactGrab";
import { rendererTreeConfig } from "./vite.rendererTree";
import { ACCOUNT_ENV_KEYS } from "@shigomori/contracts/accountServiceConfig";
import { fixedDevServerPort } from "./scripts/lib/portsEnvFile.mts";

// Preload the dynamically imported boot chunk and its CSS to avoid a round-trip
// waterfall.
function preloadBoot(): Plugin {
  return {
    name: "sm-preload-boot",
    transformIndexHtml: {
      order: "post",
      handler(html, ctx) {
        const chunks = Object.values(ctx.bundle ?? {}).flatMap((file) =>
          file.type === "chunk" ? [file] : [],
        );
        const boot = chunks.find(
          (chunk) => chunk.isDynamicEntry && chunk.name === "boot",
        );
        if (boot === undefined) return [];
        const tags: HtmlTagDescriptor[] = [boot.fileName, ...boot.imports]
          .filter((fileName) => !html.includes(`/${fileName}"`))
          .map((fileName) => ({
            tag: "link",
            attrs: {
              rel: "modulepreload",
              crossorigin: true,
              href: `/${fileName}`,
            },
            injectTo: "head",
          }));
        for (const fileName of boot.viteMetadata?.importedCss ?? []) {
          tags.push({
            tag: "link",
            attrs: {
              rel: "stylesheet",
              crossorigin: true,
              href: `/${fileName}`,
            },
            injectTo: "head",
          });
        }
        return tags;
      },
    },
  };
}

export default defineConfig(({ mode }) => {
  return mergeConfig(
    rendererTreeConfig({
      root: resolve(__dirname, "web"),
      entry: "index.html",
    }),
    {
      // Separate cache from the desktop dev server so concurrent
      // re-optimizations don't collide.
      cacheDir: resolve(__dirname, "node_modules/.vite-web"),
      envPrefix: ["VITE_", ...ACCOUNT_ENV_KEYS],
      envDir: __dirname,
      server: {
        port: fixedDevServerPort("WEB_PORT"),
        strictPort: true,
      },
      define: buildInfoDefine(mode),
      plugins: [preloadBoot()],
      build: {
        ...reactGrabBuild,
        outDir: resolve(__dirname, "dist-web"),
        emptyOutDir: true,
        // Deploy CSP disallows data: URIs for fonts and scripts.
        assetsInlineLimit: 0,
      },
    },
  );
});
