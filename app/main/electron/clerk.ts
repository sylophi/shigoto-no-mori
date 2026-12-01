// Both dev and packaged modes serve the renderer over a custom scheme: clerk-js
// rejects file:// null origins, OAuth redirects target the scheme, and Clerk
// FAPI rejects http Origin with Authorization.
import { flavor } from "../flavor";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { net, protocol } from "electron";
import { createClerkBridge } from "@clerk/electron";
import type { TokenStorage } from "@clerk/electron";
import { clerkTokenStorage } from "./clerkTokenStorage";
import { clerkFrontendHost } from "@shigomori/contracts/accountServiceConfig";
import { rendererContentPolicy } from "./contentPolicy";
import { registerScheme } from "./install";
import { byFamily } from "@shigomori/engine/platform";
import {
  RENDERER_SCHEME_HOST,
  rendererSchemeName,
  rendererSchemeOrigin,
} from "@shared/packaging/rendererScheme.mts";

export function rendererScheme(): string {
  return rendererSchemeName(flavor);
}

export function rendererSchemeUrl(): string {
  return `${rendererSchemeOrigin(flavor)}/`;
}

// Cache in memory to avoid an OS keychain decrypt on every clerk-js session
// refresh.
function memoizedTokenStorage(): TokenStorage {
  const cache = new Map<string, string | null>();
  return {
    getItem: async (key) => {
      const cached = cache.get(key);
      if (cached !== undefined) return cached;
      const value = await clerkTokenStorage.getItem(key);
      // Do not let an in-flight disk read overwrite a newer setItem.
      const raced = cache.get(key);
      if (raced !== undefined) return raced;
      cache.set(key, value);
      return value;
    },
    setItem: async (key, value) => {
      await clerkTokenStorage.setItem(key, value);
      cache.set(key, value);
    },
    removeItem: async (key) => {
      await clerkTokenStorage.removeItem(key);
      cache.set(key, null);
    },
  };
}

// Must run before app ready (scheme privilege registration) and after dev
// userData setup.
export function createDesktopClerkBridge(): { cleanup: () => void } {
  const bridge = createClerkBridge({
    storage: memoizedTokenStorage(),
    renderer: { scheme: rendererScheme(), host: RENDERER_SCHEME_HOST },
  });
  byFamily({ posix: () => {}, windows: registerScheme })();
  return bridge;
}

type SchemeHandler = (request: Request) => Response | Promise<Response>;

function forRendererHost(serve: (url: URL) => Response | Promise<Response>) {
  return (request: Request) => {
    const url = new URL(request.url);
    if (url.host !== RENDERER_SCHEME_HOST) {
      return new Response(null, { status: 404 });
    }
    return serve(url);
  };
}

function proxyHandler(devServerUrl: string): SchemeHandler {
  return forRendererHost((url) => {
    // Mutate a URL built from devServerUrl instead of resolving url.pathname
    // against it, so protocol-relative paths like //evil.example cannot
    // redirect privileged fetches.
    const target = new URL(devServerUrl);
    target.pathname = url.pathname;
    target.search = url.search;
    return net.fetch(target.toString());
  });
}

function fileHandler(rendererDir: string): SchemeHandler {
  const rootWithSep = path.resolve(rendererDir) + path.sep;
  return forRendererHost(async (url) => {
    let pathname: string;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch {
      return new Response(null, { status: 404 });
    }
    const file = path.resolve(
      rootWithSep,
      pathname === "/" ? "index.html" : `.${pathname}`,
    );
    // Prevent ../ traversal outside the renderer bundle.
    if (!file.startsWith(rootWithSep)) {
      return new Response(null, { status: 404 });
    }
    try {
      return await net.fetch(pathToFileURL(file).toString());
    } catch {
      return new Response(null, { status: 404 });
    }
  });
}

function underPolicy(serve: SchemeHandler, policy: string): SchemeHandler {
  return async (request) => {
    const response = await serve(request);
    const headers = new Headers(response.headers);
    headers.set("Content-Security-Policy", policy);
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  };
}

export function serveRendererOverScheme(
  target: { rendererDir: string } | { devServerUrl: string },
  clerkPublishableKey: string,
): void {
  const dev = "devServerUrl" in target;
  protocol.handle(
    rendererScheme(),
    underPolicy(
      dev ? proxyHandler(target.devServerUrl) : fileHandler(target.rendererDir),
      rendererContentPolicy({
        clerkHost: clerkFrontendHost(clerkPublishableKey),
        dev,
      }),
    ),
  );
}
