import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@astrojs/react";
import tailwindcss from "@tailwindcss/vite";
import { insideTheRoot } from "@shigomori/ui/styles/insideTheRoot.ts";
import type { AstroIntegration } from "astro";
import { defineConfig } from "astro/config";
import type { Plugin } from "vite";
import {
  fixtureAliases,
  fixtureDefine,
} from "shigoto-no-mori/lab/fake-host/vite.base.ts";
import { dedupe } from "shigoto-no-mori/vite.dedupe.ts";
import {
  serveMaterialIcons,
  writeMaterialIcons,
} from "shigoto-no-mori/vite.materialIcons.ts";
import { reactCompiler } from "shigoto-no-mori/vite.reactCompiler.ts";

const app = resolve(dirname(fileURLToPath(import.meta.url)), "../app");

// Resolve shared packages from app/ because marketing/ only installs React.
function resolveSharedFromApp(): Plugin {
  const shared = new Set(dedupe);
  const from = resolve(app, "package.json");
  return {
    name: "resolve-shared-from-app",
    enforce: "pre",
    resolveId(id, importer, options) {
      const name = id.startsWith("@")
        ? id.split("/", 2).join("/")
        : id.split("/", 1)[0];
      if (name === undefined || !shared.has(name) || importer === from) {
        return null;
      }
      return this.resolve(id, from, { ...options, skipSelf: true });
    },
  };
}

// Stub app stylesheets already provided by the page so Astro does not block
// first paint with them.
function pageHasAppStylesheets(): Plugin {
  const boot = resolve(app, "renderer/boot.tsx");
  const empty = "\0page-has-it";
  return {
    name: "page-has-app-stylesheets",
    enforce: "pre",
    resolveId(id, importer) {
      if (importer !== boot) return null;
      return id === "./app.css" || id === "@shigomori/ui/styles/fonts.css"
        ? empty
        : null;
    },
    load(id) {
      return id === empty ? "" : null;
    },
  };
}

function materialIcons(): AstroIntegration {
  return {
    name: "material-icons",
    hooks: {
      "astro:server:setup": ({ server }) => {
        serveMaterialIcons(server.middlewares);
      },
      "astro:build:done": ({ dir }) => {
        writeMaterialIcons(fileURLToPath(dir));
      },
    },
  };
}

export default defineConfig({
  site: "https://shigomori.com",
  devToolbar: { enabled: false },
  // Default "jsx" mode collapses "like\n<code>" into "like<code>".
  compressHTML: true,
  // Exclude app/ and packages/ from Fast Refresh since there are no dev islands
  // for them.
  integrations: [react({ exclude: /\/(app|packages)\// }), materialIcons()],
  vite: {
    // Keep assets as separate files so CSP needs no inline or data exceptions.
    build: { assetsInlineLimit: 0 },
    resolve: { alias: fixtureAliases },
    define: fixtureDefine,
    css: { postcss: { plugins: [insideTheRoot()] } },
    plugins: [
      resolveSharedFromApp(),
      pageHasAppStylesheets(),
      tailwindcss(),
      reactCompiler(),
    ],
  },
});
