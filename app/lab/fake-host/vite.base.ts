// Its own module rather than named exports beside a default one, which
// vite's config bundler warns about.
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { FAKE_APP_VERSION } from "@shigomori/ui/fixtures/fixtures.ts";
import { mergeConfig, type Plugin, type UserConfig } from "vite";
import {
  rendererTreeAliases,
  rendererTreeConfig,
} from "../../vite.rendererTree";
import { fixedDevServerPort } from "../../scripts/lib/portsEnvFile.mts";

const here = dirname(fileURLToPath(import.meta.url));
const appRoot = resolve(here, "..", "..");

// Each flavor's own prebundle cache: sharing one, a flavor starting
// re-optimizes over the other's, whose page then asks for deps it replaced.
const CACHE_DIRS = {
  FAKE_HOST_PORT: ".vite-fake-host",
  FAKE_HOST_WEB_PORT: ".vite-fake-host-web",
} as const;

const clerkStubAliases = {
  "@clerk/electron/react": resolve(here, "clerkStub.tsx"),
  "@clerk/react": resolve(here, "clerkStub.tsx"),
};

export const fixtureAliases = { ...clerkStubAliases, ...rendererTreeAliases };

export const fixtureDefine = {
  __APP_VERSION__: JSON.stringify(FAKE_APP_VERSION),
  __APP_COMMIT__: JSON.stringify("fake-host"),
};

export function fakeHostBaseConfig(opts: {
  portKey: "FAKE_HOST_PORT" | "FAKE_HOST_WEB_PORT";
  entry: string;
}): UserConfig {
  return mergeConfig(rendererTreeConfig({ root: here, entry: opts.entry }), {
    resolve: { alias: clerkStubAliases },
    server: {
      port: fixedDevServerPort(opts.portKey),
      strictPort: true,
    },
    cacheDir: resolve(appRoot, "node_modules", CACHE_DIRS[opts.portKey]),
    define: fixtureDefine,
  });
}

// vite's SPA fallback only serves index.html, the desktop entry.
export function webShellFallback(
  wanted: (search: URLSearchParams) => boolean,
): Plugin {
  return {
    name: "fake-host-web-html-fallback",
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        const [pathname, search] = (req.url ?? "/").split("?");
        const wantsDocument =
          req.headers.accept?.includes("text/html") === true;
        if (
          wantsDocument &&
          pathname !== undefined &&
          !pathname.includes(".") &&
          wanted(new URLSearchParams(search))
        ) {
          req.url = `/web.html${search !== undefined ? `?${search}` : ""}`;
        }
        next();
      });
    },
  };
}
